import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Preloads all rigged, skeletally-animated 3D `.glb` character assets
 * (Runner Human, Runner Tech-Bot, Inspector Guard, and Chasing Hound).
 */
export async function loadCharacterModels(loadingManager = undefined) {
  const loader = new GLTFLoader(loadingManager);

  const loadOne = (url) =>
    new Promise((resolve) => {
      loader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => {
          console.warn(`[Models] Failed to load ${url}:`, err);
          resolve(null);
        }
      );
    });

  const [runnerHuman, runnerBot, guard, hound] = await Promise.all([
    loadOne('./models/runner_human.glb'),
    loadOne('./models/runner_bot.glb'),
    loadOne('./models/guard.glb'),
    loadOne('./models/hound.glb'),
  ]);

  return {
    runnerHuman,
    runnerBot,
    guard,
    hound,
  };
}

/**
 * Safely clones a loaded GLTF scene (preserving SkinnedMesh skeleton bindings)
 * and clones materials so each character can be tinted independently.
 */
export function cloneRiggedGLTF(gltf) {
  if (!gltf || !gltf.scene) return null;
  const root = SkeletonUtils.clone(gltf.scene);
  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.isSkinnedMesh) {
        obj.frustumCulled = false;
      }
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => m.clone());
      } else if (obj.material) {
        obj.material = obj.material.clone();
      }
    }
  });
  return { root, animations: gltf.animations || [] };
}
