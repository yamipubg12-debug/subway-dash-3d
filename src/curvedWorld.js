import * as THREE from 'three';

/**
 * Shared Subway Surfers Curved-World Vertex Shader Uniforms.
 * Every 3D world material binds these same uniform objects so updating
 * uCurveX / uCurveY once per frame smoothly curves the entire world,
 * including tracks, trains, buildings, coins, and rigged GLB characters.
 */
export const curvedUniforms = {
  uCurveX: { value: 0.0 },
  uCurveY: { value: -0.00125 },
  uCurveOriginZ: { value: 0.0 },
};

const CURVED_UNIFORM_DECL = /* glsl */ `
uniform float uCurveX;
uniform float uCurveY;
uniform float uCurveOriginZ;
`;

const CURVED_PROJECT_VERTEX = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 cwWorldPos = modelMatrix * mvPosition;
float cwDist = max( 0.0, uCurveOriginZ - cwWorldPos.z );
float cwD2 = cwDist * cwDist;
cwWorldPos.x += cwD2 * uCurveX;
cwWorldPos.y += cwD2 * uCurveY;
mvPosition = viewMatrix * cwWorldPos;
gl_Position = projectionMatrix * mvPosition;
`;

/**
 * Injects Curved-World vertex displacement into a Three.js Material.
 * Safe for MeshStandardMaterial, MeshBasicMaterial, MeshPhysicalMaterial,
 * MeshLambertMaterial, MeshPhongMaterial, and SkinnedMesh materials.
 */
export function applyCurvedWorld(material) {
  if (!material) return material;
  if (Array.isArray(material)) {
    for (const m of material) applyCurvedWorld(m);
    return material;
  }
  if (
    material.isSpriteMaterial ||
    material.isShaderMaterial ||
    material.isPointsMaterial ||
    material.userData?._curvedWorldApplied
  ) {
    return material;
  }

  material.userData = material.userData || {};
  material.userData._curvedWorldApplied = true;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uCurveX = curvedUniforms.uCurveX;
    shader.uniforms.uCurveY = curvedUniforms.uCurveY;
    shader.uniforms.uCurveOriginZ = curvedUniforms.uCurveOriginZ;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CURVED_UNIFORM_DECL}`)
      .replace('#include <project_vertex>', CURVED_PROJECT_VERTEX);
  };

  const prevKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => {
    const base = prevKey ? prevKey() : '';
    return base ? `${base}|curved-world-v1` : 'curved-world-v1';
  };
  material.needsUpdate = true;
  return material;
}

/**
 * Applies Curved-World vertex displacement to every mesh material in an Object3D subtree.
 */
export function applyCurvedWorldToObject(root, { disableSkinnedCulling = true } = {}) {
  if (!root) return root;
  root.traverse((obj) => {
    if (obj.isMesh) {
      if (disableSkinnedCulling && obj.isSkinnedMesh) {
        obj.frustumCulled = false;
      }
      if (obj.material) {
        applyCurvedWorld(obj.material);
      }
    }
  });
  return root;
}

/**
 * Updates global horizon curvature and gentle sweeping horizontal bends
 * as the runner progresses down the track.
 */
export function updateCurvedWorld(distance, isPlaying, elapsed, isJetpack = false) {
  if (!isPlaying) {
    // Classic subtle Subway Surfers horizon curve on the start menu
    curvedUniforms.uCurveX.value = THREE.MathUtils.lerp(curvedUniforms.uCurveX.value, 0.00045, 0.06);
    curvedUniforms.uCurveY.value = THREE.MathUtils.lerp(curvedUniforms.uCurveY.value, -0.0011, 0.06);
    return;
  }

  // Smooth, readable sweeping S-bends along the tracks (never disorienting!)
  const bendWave =
    Math.sin(distance * 0.0042 + 0.4) * 0.00105 +
    Math.sin(distance * 0.0017 + 1.9) * 0.00055;
  const targetY = isJetpack ? -0.00095 : -0.00138 + Math.sin(elapsed * 0.25) * 0.00012;

  curvedUniforms.uCurveX.value = THREE.MathUtils.lerp(curvedUniforms.uCurveX.value, bendWave, 0.08);
  curvedUniforms.uCurveY.value = THREE.MathUtils.lerp(curvedUniforms.uCurveY.value, targetY, 0.08);
}
