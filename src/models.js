import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyCurvedWorld } from './curvedWorld.js';

const DEFAULT_MANIFEST = {
  jake: null,
  tricky: null,
  fresh: null,
  king: null,
  yutani: './models/runner_bot.glb',
  guard: null,
  bulldog: null,
};

const _scratchBox = new THREE.Box3();
const _scratchSize = new THREE.Vector3();

/**
 * Loads the optional character GLB manifest and preloads any configured rigged
 * `.glb` models (Jake, Inspector Guard, Bulldog, Yutani, etc.) with graceful
 * fallback to null for any character slot not assigned a `.glb` file yet.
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
  const urlCache = new Map();

  const loadUrl = (url) => {
    if (!url || typeof url !== 'string') return Promise.resolve(null);
    if (urlCache.has(url)) return urlCache.get(url);
    const p = new Promise((resolve) => {
      loader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        () => resolve(null)
      );
    });
    urlCache.set(url, p);
    return p;
  };

  const keys = Object.keys(manifest);
  const loaded = await Promise.all(keys.map((k) => loadUrl(manifest[k])));
  const models = {};
  for (let i = 0; i < keys.length; i++) {
    models[keys[i]] = loaded[i];
  }
  // Backward-compatible alias for Yutani robot
  models.runnerBot = models.yutani || null;
  return models;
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
        if (onMaterial) onMaterial(cloned, obj);
        applyCurvedWorld(cloned);
        return cloned;
      });
    } else if (obj.material) {
      const cloned = obj.material.clone();
      if (onMaterial) onMaterial(cloned, obj);
      applyCurvedWorld(cloned);
      obj.material = cloned;
    }
  });

  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(root);
  inner.rotation.y = yawOffset;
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
    stumble: ['Stumble', 'Trip', 'Hit', 'No', 'Death', 'Run', 'Idle'],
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
