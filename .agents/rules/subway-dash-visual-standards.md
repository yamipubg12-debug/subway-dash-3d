---
trigger: model_decision
description: Pixar / Subway Surfers 3D visual, lighting contrast, foliage, camera framing, crash-recoil, and .glb character standards for Subway Dash 3D.
---

# Subway Dash 3D — 3D Visual & Framing Standards

When modifying 3D rendering, world geometry, materials, camera, `.glb` models, or entity animations in `subway-runner`:

1. **Preserve HUD & Core Gameplay**: Never alter HUD/UI (`index.html`, `style.css`, `src/ui.js`), controls, power-ups, or `localStorage` shop logic unless explicitly requested.
2. **High-Contrast Pixar Lighting (Day Baselines + Sunset/Night Protection)**:
   - **Day Mode Starting Targets (Baselines, Not Absolute Locks)**: Use warm `DirectionalLight` (`#fff1d0`, intensity ~2.55) with `PCFShadowMap` bounds tightly focused ahead of the player (`left/right ±14`, `top 26`, `bottom -16`), restrained `HemisphereLight` (~0.62), `environmentIntensity` (~0.36), `rimLight` (~0.24), and `toneMappingExposure` (~0.95) so cast shadows read crisply on tracks, trains, and brick walls without blowing out highlights. Treat these values as **starting targets**—re-tune gently if albedo/PBR textures change later.
   - **Protect Sunset & Night Modes**: The numeric baselines above apply **only to Day mode**. Preserve distinct Sunset and Night lighting contrast, color temperatures, emissive lamps/windows, and horizon-matched `THREE.Fog`—never overwrite Sunset or Night phases with Day values.
   - Maintain rich material saturation on track ballast, brick walls, concrete caps, and building facades, keeping `THREE.Fog` locked to the sky horizon color across Day / Sunset / Night.
3. **Grounded Contact-Shadow AO Everywhere**:
   - Maintain soft dark contact-shadow AO planes along retaining wall bases, beneath stationary & moving trains, beneath all low/high barriers, beneath tree trunks, and dynamically tracking beneath the player.
4. **Stylized Multi-Cluster Foliage (No Basic Spheres)**:
   - Build trees from 4–6 overlapping rounded clusters (`IcosahedronGeometry`) with a bottom-to-top olive-green → emerald → sunlit warm lime-green gradient, a tapered textured bark trunk with root flare, and a soft dark ground shadow disc.
5. **Unobstructed Lower-Third Runner & Side-Flanking Chasers**:
   - Frame the runner centered in the lower-third of the viewport with clear sightlines down all 3 lanes.
   - Position the Inspector Guard and Bulldog behind and laterally offset to the sides (shifting inward away from retaining walls on outer lanes) so they never occlude the runner from the camera.
6. **Zero-Clipping Collision Recoil**:
   - On obstacle impact, snap/recoil the runner backward in front of the obstacle (`z = obstacle.z + obstacle.halfLen + clearance`) with a visible backward-recoil pose for ~0.34s before displaying the `CAUGHT!` modal.
7. **Rigged `.glb` Character Asset Standards**:
   - Every imported `.glb` character (e.g., `jake.glb`, `guard.glb`, `bulldog.glb`, `yutani.glb`) MUST stay **<= 15k triangles** with textures **<= 1024×1024** and use **Draco or Meshopt compression**.
   - Traverse every loaded `.glb` mesh to keep the `onBeforeCompile` curved-world vertex shader intact alongside skeletal skinning (`SkinnedMesh`), original PBR textures, shadow casting/receiving, and `AnimationMixer` cross-fade clips (`Run`, `Jump`, `Roll`, `Stumble`, `Idle`) with graceful fallback to procedural characters if a `.glb` is missing.
8. **iPhone Safari 60 FPS Budget**:
   - Keep DPR capped at `Math.min(window.devicePixelRatio, 1.5)`, world textures `<= 1024×1024`, curved-world shader preserved across `InstancedMesh` and `SkinnedMesh`, and zero per-frame `Vector3`/`Matrix4`/`Color` allocations in the render loop.
