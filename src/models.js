import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyCurvedWorld } from './curvedWorld.js';

const DEFAULT_MANIFEST = {
  jake: { url: './models/jake.glb', yawOffset: Math.PI },
  tricky: null,
  fresh: null,
  king: null,
  yutani: './models/runner_bot.glb',
  guard: { url: './models/guard.glb', yawOffset: 0 },
  bulldog: null,
};

const _scratchBox = new THREE.Box3();
const _scratchSize = new THREE.Vector3();
const IS_MOBILE = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

/**
 * Loads the optional character GLB manifest and preloads any configured rigged
 * `.glb` models (Draco & Meshopt compressed supported) with graceful fallback
 * to null for any character slot not assigned a `.glb` file yet.
 */
export async function loadCharacterModels(loadingManager = undefined) {
  let manifest = { ...DEFAULT_MANIFEST };
  try {
    const res = await fetch('./models/manifest.json');
    if (res.ok) {
      const parsed = await res.json();
      if (parsed && typeof parsed === 'object') {
        manifest = { ...manifest, ...parsed };
      }
    }
  } catch {
    // Keep default manifest if manifest.json cannot be fetched
  }

  const loader = new GLTFLoader(loadingManager);
  const dracoLoader = new DRACOLoader(loadingManager);
  dracoLoader.setDecoderPath('./draco/');
  loader.setDRACOLoader(dracoLoader);
  loader.setMeshoptDecoder(MeshoptDecoder);

  const urlCache = new Map();

  const loadEntry = (entry) => {
    const url = typeof entry === 'string' ? entry : entry && typeof entry === 'object' ? entry.url : null;
    const yawOffset = entry && typeof entry === 'object' && typeof entry.yawOffset === 'number' ? entry.yawOffset : undefined;
    if (!url || typeof url !== 'string') return Promise.resolve(null);
    if (!urlCache.has(url)) {
      const p = new Promise((resolve) => {
        loader.load(
          url,
          (gltf) => resolve(gltf),
          undefined,
          () => resolve(null)
        );
      });
      urlCache.set(url, p);
    }
    return urlCache.get(url).then((gltf) => {
      if (!gltf) return null;
      return yawOffset !== undefined ? { ...gltf, manifestYawOffset: yawOffset } : gltf;
    });
  };

  const keys = Object.keys(manifest);
  try {
    const loaded = await Promise.all(keys.map((k) => loadEntry(manifest[k])));
    const models = {};
    for (let i = 0; i < keys.length; i++) {
      models[keys[i]] = loaded[i];
    }
    // Backward-compatible alias for Yutani robot
    models.runnerBot = models.yutani || null;
    return models;
  } finally {
    dracoLoader.dispose();
  }
}

function tuneGLBMaterialTextures(mat) {
  if (!IS_MOBILE) return;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
    if (mat[key]) mat[key].anisotropy = 1;
  }
}

/**
 * Clones a loaded GLTF scene (preserving skinning & original PBR maps: albedo,
 * normalMap, roughnessMap, metalnessMap, emissiveMap), injects the Curved-World
 * vertex shader, enables shadows, and normalizes height so feet sit cleanly at y = 0.
 */
export function prepareRiggedGLB(
  gltf,
  { targetHeight = 1.9, yawOffset = Math.PI, castShadow = true, receiveShadow = true, onMaterial = null } = {}
) {
  if (!gltf || !gltf.scene) return null;

  const root = SkeletonUtils.clone(gltf.scene);
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = castShadow;
    obj.receiveShadow = receiveShadow;
    if (obj.isSkinnedMesh) {
      obj.frustumCulled = false;
    }

    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => {
        const cloned = m.clone();
        tuneGLBMaterialTextures(cloned);
        if (onMaterial) onMaterial(cloned, obj);
        applyCurvedWorld(cloned);
        return cloned;
      });
    } else if (obj.material) {
      const cloned = obj.material.clone();
      tuneGLBMaterialTextures(cloned);
      if (onMaterial) onMaterial(cloned, obj);
      applyCurvedWorld(cloned);
      obj.material = cloned;
    }
  });

  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);
  inner.rotation.y = typeof gltf.manifestYawOffset === 'number' ? gltf.manifestYawOffset : yawOffset;
  holder.add(inner);

  holder.updateMatrixWorld(true);
  _scratchBox.setFromObject(inner);
  _scratchBox.getSize(_scratchSize);

  if (_scratchSize.y > 0.001) {
    const s = targetHeight / _scratchSize.y;
    inner.scale.multiplyScalar(s);
    holder.updateMatrixWorld(true);
    _scratchBox.setFromObject(inner);
    inner.position.y -= _scratchBox.min.y;
  }

  return {
    holder,
    inner,
    root,
    animations: gltf.animations || [],
  };
}

function findClipByAliases(clips, aliases) {
  for (const name of aliases) {
    const exact = clips.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (exact) return exact;
  }
  for (const name of aliases) {
    const partial = clips.find((c) => c.name.toLowerCase().includes(name.toLowerCase()));
    if (partial) return partial;
  }
  return null;
}

/**
 * Wires up THREE.AnimationMixer with smooth cross-fades for standard runner
 * states: Run, Jump, Roll, Stumble, and Idle.
 */
export function createRiggedAnimator(root, animations = []) {
  const mixer = new THREE.AnimationMixer(root);
  const clipSpecs = {
    idle: ['Idle', 'Standing', 'Survey', 'Breathing'],
    run: ['Run', 'Running', 'Sprint', 'Gallop', 'Walk'],
    jump: ['Jump', 'WalkJump', 'Leap', 'Run', 'Running'],
    roll: ['Roll', 'Slide', 'Sneak_Pose', 'Crouch', 'Sitting', 'Idle'],
    stumble: ['Stumble', 'Trip', 'Hit', 'sad_pose', 'headShake', 'No', 'Death', 'Run', 'Idle'],
  };

  const actions = {};
  const fallbackClip = animations[0] || null;
  for (const [key, aliases] of Object.entries(clipSpecs)) {
    const clip = findClipByAliases(animations, aliases) || fallbackClip;
    if (clip) {
      actions[key] = mixer.clipAction(clip);
    }
  }

  let activeName = null;

  return {
    mixer,
    actions,
    play(name, fadeSeconds = 0.14, timeScale = 1.0) {
      const targetKey = actions[name] ? name : 'idle';
      const next = actions[targetKey];
      if (!next) return;
      next.setEffectiveTimeScale(timeScale);
      if (activeName === targetKey) return;

      const prev = activeName ? actions[activeName] : null;
      next.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight(1).play();
      if (prev && prev !== next) {
        prev.crossFadeTo(next, fadeSeconds, false);
      }
      activeName = targetKey;
    },
    update(dt) {
      mixer.update(dt);
    },
    dispose() {
      mixer.stopAllAction();
    },
  };
}
