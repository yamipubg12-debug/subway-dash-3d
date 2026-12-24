import * as THREE from 'three';
import { CHARACTERS, HOVERBOARDS, PHYSICS } from './config.js';
import { applyCurvedWorld, applyCurvedWorldToObject } from './curvedWorld.js';
import { cloneRiggedGLTF } from './models.js';

// --- Shared Soft Ground Contact Shadow Texture ---
let _softShadowTex = null;
function getSoftShadowTexture() {
  if (_softShadowTex) return _softShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.58)');
  g.addColorStop(0.5, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _softShadowTex = new THREE.CanvasTexture(canvas);
  _softShadowTex.colorSpace = THREE.SRGBColorSpace;
  return _softShadowTex;
}

function disposeHierarchy(root, skipResources = null) {
  const geos = new Set();
  const mats = new Set();
  root.traverse((obj) => {
    if (obj.geometry && (!skipResources || !skipResources.has(obj.geometry))) {
      geos.add(obj.geometry);
    }
    if (obj.material) {
      const arr = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of arr) {
        if (!skipResources || !skipResources.has(m)) mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

function findBoneByPattern(root, regex) {
  let found = null;
  root.traverse((obj) => {
    if (!found && obj.isBone && regex.test(obj.name)) {
      found = obj;
    }
  });
  return found;
}

function findClip(clips, names) {
  for (const name of names) {
    const exact = clips.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (exact) return exact;
  }
  for (const name of names) {
    const partial = clips.find((c) => c.name.toLowerCase().includes(name.toLowerCase()));
    if (partial) return partial;
  }
  return clips[0] || null;
}

/**
 * Normalizes a rigged GLB model so its feet rest cleanly at y = 0 and its total
 * height equals `targetHeight` meters. Returns a wrapper Group containing the model.
 */
function wrapAndNormalizeModel(modelRoot, targetHeight, yawOffset = 0) {
  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(modelRoot);
  inner.rotation.y = yawOffset;
  holder.add(inner);

  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  box.getSize(size);

  if (size.y > 0.001) {
    const s = targetHeight / size.y;
    inner.scale.multiplyScalar(s);
    holder.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(inner);
    inner.position.y -= box2.min.y;
  }

  applyCurvedWorldToObject(holder);
  return { holder, inner };
}

function attachToBoneMeterSpace(bone, child, offsetMeters = [0, 0, 0]) {
  if (!bone) return false;
  bone.updateWorldMatrix(true, false);
  const ws = new THREE.Vector3();
  bone.getWorldScale(ws);
  const invX = 1 / Math.max(0.0005, Math.abs(ws.x));
  const invY = 1 / Math.max(0.0005, Math.abs(ws.y));
  const invZ = 1 / Math.max(0.0005, Math.abs(ws.z));

  const wrapper = new THREE.Group();
  wrapper.scale.set(invX, invY, invZ);
  wrapper.position.set(offsetMeters[0] * invX, offsetMeters[1] * invY, offsetMeters[2] * invZ);
  wrapper.add(child);
  bone.add(wrapper);
  return true;
}

// =============================================================================
// 1. RUNNER ENTITY (Real Rigged & Skeletally-Animated `.glb` 3D Character!)
// =============================================================================
export class RunnerEntity {
  constructor(characterId = 'jake', boardId = 'classic', models = null) {
    this.models = models;
    this.group = new THREE.Group();
    this.bodyRoot = new THREE.Group();
    this.group.add(this.bodyRoot);

    this.animTime = 0;
    this.rollVisualAngle = 0;
    this.stumbleTimer = 0;
    this.mixer = null;
    this.actions = {};
    this.activeActionName = null;
    this.isBotModel = false;
    this._superShoeGlows = [];

    this._buildCharacter(characterId);
    this._buildPowerupRigs(boardId);
  }

  _buildCharacter(characterId) {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.actions = {};
    this.activeActionName = null;
    this._superShoeGlows = [];

    if (this.bodyRoot.children.length > 0) {
      disposeHierarchy(this.bodyRoot);
      while (this.bodyRoot.children.length > 0) {
        this.bodyRoot.remove(this.bodyRoot.children[0]);
      }
    }

    const cfg = CHARACTERS.find((c) => c.id === characterId) || CHARACTERS[0];
    const C = cfg.colors;

    // Soft Gaussian ground contact shadow (curved with track!)
    const shadowMat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        map: getSoftShadowTexture(),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    this.shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), shadowMat);
    this.shadowDisc.rotation.x = -Math.PI / 2;
    this.shadowDisc.position.y = 0.035;
    this.bodyRoot.add(this.shadowDisc);

    // Character rig pivot (for yaw, lean, roll, hoverboard elevation)
    this.rig = new THREE.Group();
    this.bodyRoot.add(this.rig);

    const useBot = characterId === 'yutani' && this.models?.runnerBot;
    const sourceGltf = useBot ? this.models.runnerBot : this.models?.runnerHuman;
    this.isBotModel = Boolean(useBot);

    const cloned = cloneRiggedGLTF(sourceGltf);

    if (cloned) {
      const { root, animations } = cloned;

      // Style GLB materials vibrantly to match each Subway Surfers character
      const hoodieCol = new THREE.Color(C.hoodie);
      const pantsCol = new THREE.Color(C.pants);
      const accentCol = new THREE.Color(C.accent);
      const shoeCol = new THREE.Color(C.shoes);

      if (useBot) {
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            const mName = (m.name || '').toLowerCase();
            if (mName.includes('main')) {
              m.color.copy(hoodieCol);
              m.roughness = 0.35;
              m.metalness = 0.25;
            } else if (mName.includes('grey') || mName.includes('gray')) {
              m.color.copy(pantsCol);
              m.roughness = 0.45;
              m.metalness = 0.35;
            } else if (mName.includes('black')) {
              m.color.setHex(0x162231);
              m.roughness = 0.25;
              m.metalness = 0.5;
            }
          }
        });
      } else {
        // Xbot.glb: Beta_Surface = sleek outerwear, Beta_Joints = inner athletic layers
        root.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            const n = (m.name || obj.name || '').toLowerCase();
            if (n.includes('joints') || n === 'mesh') {
              m.color.copy(pantsCol).lerp(accentCol, 0.28);
              m.roughness = 0.52;
              m.metalness = 0.16;
            } else {
              m.color.copy(hoodieCol);
              m.roughness = 0.44;
              m.metalness = 0.14;
            }
          }
        });
      }

      // Both Xbot.glb and RobotExpressive.glb face +Z by default; rotate PI to run forward along -Z
      const { holder } = wrapAndNormalizeModel(root, 1.9, Math.PI);
      this.modelHolder = holder;
      this.rig.add(holder);

      // Attach Signature Streetwear Headwear & Backpack to real Skeleton Bones!
      const headBone = findBoneByPattern(root, /head$/i) || findBoneByPattern(root, /head/i);
      const spineBone = findBoneByPattern(root, /spine2|chest|torso/i) || findBoneByPattern(root, /spine1/i);
      const footLBone = findBoneByPattern(root, /left.*foot|foot\.l/i);
      const footRBone = findBoneByPattern(root, /right.*foot|foot\.r/i);

      if (!useBot && headBone) {
        const hatGroup = this._buildHeadwear(cfg);
        // Xbot head bone faces +Z in local space; headwear faces -Z so flip PI on Y
        hatGroup.rotation.y = Math.PI;
        attachToBoneMeterSpace(headBone, hatGroup, [0, 0.1, 0]);
      }

      if (spineBone) {
        const packGroup = this._buildBackpack(C);
        packGroup.rotation.y = Math.PI;
        attachToBoneMeterSpace(spineBone, packGroup, [0, 0.08, -0.18]);
      }

      // Glowing Super Sneakers rings attached right to the running feet!
      const superMat = applyCurvedWorld(
        new THREE.MeshStandardMaterial({
          color: 0x22c55e,
          emissive: 0x10b981,
          emissiveIntensity: 1.0,
          metalness: 0.35,
          roughness: 0.22,
        })
      );
      const shoeGlowGeo = new THREE.TorusGeometry(0.14, 0.045, 8, 16);
      shoeGlowGeo.rotateX(Math.PI / 2);

      for (const fb of [footLBone, footRBone]) {
        if (fb) {
          const glow = new THREE.Mesh(shoeGlowGeo, superMat);
          glow.visible = false;
          attachToBoneMeterSpace(fb, glow, [0, -0.04, 0.04]);
          this._superShoeGlows.push(glow);
        }
      }

      // Set up Three.js AnimationMixer with smooth crossfade actions
      this.mixer = new THREE.AnimationMixer(root);
      const idleClip = findClip(animations, ['idle', 'Idle', 'Standing']);
      const runClip = findClip(animations, ['run', 'Running', 'Run']);
      const jumpClip = findClip(animations, ['Jump', 'WalkJump', 'run', 'Running']);
      const rollClip = findClip(animations, ['sneak_pose', 'Sitting', 'idle', 'Idle']);
      const danceClip = findClip(animations, ['Dance', 'Wave', 'agree', 'idle', 'Idle']);

      if (idleClip) this.actions.idle = this.mixer.clipAction(idleClip);
      if (runClip) this.actions.run = this.mixer.clipAction(runClip);
      if (jumpClip) this.actions.jump = this.mixer.clipAction(jumpClip);
      if (rollClip) this.actions.roll = this.mixer.clipAction(rollClip);
      if (danceClip) this.actions.menu = this.mixer.clipAction(danceClip);

      // Start smoothly in idle
      this._playAction('idle', 0.01);
    } else {
      // Minimal graceful fallback only if GLB failed to load
      const fallbackMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.hoodie, roughness: 0.5 }));
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.95, 8, 14), fallbackMat);
      body.position.y = 0.95;
      body.castShadow = true;
      this.rig.add(body);
    }
  }

  _buildHeadwear(cfg) {
    const C = cfg.colors;
    const g = new THREE.Group();
    const hatMat = applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        color: C.hat,
        roughness: 0.45,
        metalness: cfg.hatType === 'crown' ? 0.85 : 0.08,
      })
    );
    const accentMat = applyCurvedWorld(
      new THREE.MeshStandardMaterial({ color: C.accent, roughness: 0.38, metalness: 0.15 })
    );

    if (cfg.hatType === 'cap') {
      // Iconic Subway Surfers backward street cap!
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), hatMat);
      crown.position.set(0, 0.02, 0);
      const brim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.145, 0.026, 12, 1, false, -Math.PI * 0.45, Math.PI * 0.9),
        accentMat
      );
      brim.position.set(0, 0.04, 0.11);
      brim.rotation.x = 0.18;
      g.add(crown, brim);
    } else if (cfg.hatType === 'beanie') {
      const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), hatMat);
      beanie.position.set(0, 0.08, 0.02);
      beanie.scale.set(1.0, 0.92, 1.08);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.032, 8, 16), accentMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = 0.04;
      g.add(beanie, cuff);
    } else if (cfg.hatType === 'hightop') {
      const hair = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.17, 12), hatMat);
      hair.position.y = 0.14;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 6, 16, Math.PI), accentMat);
      band.position.y = 0.02;
      const cupGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.048, 12);
      cupGeo.rotateZ(Math.PI / 2);
      const cupL = new THREE.Mesh(cupGeo, accentMat);
      cupL.position.set(-0.16, 0.0, 0);
      const cupR = cupL.clone();
      cupR.position.x = 0.16;
      g.add(hair, band, cupL, cupR);
    } else if (cfg.hatType === 'crown') {
      const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.135, 0.14, 8), hatMat);
      crownBase.position.y = 0.15;
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.048),
        applyCurvedWorld(
          new THREE.MeshStandardMaterial({
            color: 0xef4444,
            emissive: 0x991b1b,
            emissiveIntensity: 0.7,
            metalness: 0.4,
            roughness: 0.15,
          })
        )
      );
      gem.position.set(0, 0.16, 0.14);
      g.add(crownBase, gem);
    }
    return g;
  }

  _buildBackpack(C) {
    const g = new THREE.Group();
    const darkMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.12 }));
    const accentMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.hat || C.accent, roughness: 0.42, metalness: 0.15 }));
    const metalMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.85 }));

    const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.22, 6, 10), darkMat);
    pack.scale.set(1.12, 1.0, 0.68);
    pack.castShadow = true;

    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.09), accentMat);
    pocket.position.set(0, -0.07, 0.1);

    const sprayCan = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.19, 8), accentMat);
    sprayCan.position.set(0.19, 0.02, 0.04);
    sprayCan.rotation.z = -0.18;
    const sprayCap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.038, 0.045, 8), metalMat);
    sprayCap.position.set(0.21, 0.12, 0.04);

    g.add(pack, pocket, sprayCan, sprayCap);
    return g;
  }

  _playAction(name, fadeSeconds = 0.14) {
    if (this.activeActionName === name || !this.actions[name]) return;
    const next = this.actions[name];
    const prev = this.activeActionName ? this.actions[this.activeActionName] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fadeSeconds, false);
    }
    this.activeActionName = name;
  }

  _buildPowerupRigs(boardId) {
    // 1. Twin-Thruster Paint Jetpack Rig
    this.jetpackRig = new THREE.Group();
    this.jetpackRig.position.set(0, 1.32, 0.34);
    this.jetpackRig.visible = false;

    const tankMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.55, roughness: 0.28 }));
    const chromeMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.18 }));
    const nozzleMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.72, roughness: 0.28 }));
    const flameOuterMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xff6a00, transparent: true, opacity: 0.9 }));
    const flameInnerMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xfff7b8 }));

    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.14), chromeMat);
    bridge.position.y = 0.08;
    this.jetpackRig.add(bridge);

    this.jetFlames = [];
    for (const sx of [-0.18, 0.18]) {
      const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.125, 0.44, 8, 12), tankMat);
      tank.position.x = sx;
      const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.128, 0.022, 6, 12), chromeMat);
      collarRing.rotation.x = Math.PI / 2;
      collarRing.position.set(sx, 0.14, 0);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.135, 0.16, 12), nozzleMat);
      nozzle.position.set(sx, -0.35, 0);

      const flameGroup = new THREE.Group();
      flameGroup.position.set(sx, -0.44, 0);
      const outerCone = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.88, 10), flameOuterMat);
      outerCone.rotation.x = Math.PI;
      outerCone.position.y = -0.44;
      const innerCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.58, 8), flameInnerMat);
      innerCone.rotation.x = Math.PI;
      innerCone.position.y = -0.29;
      flameGroup.add(outerCone, innerCone);

      this.jetFlames.push(flameGroup);
      this.jetpackRig.add(tank, collarRing, nozzle, flameGroup);
    }
    this.rig.add(this.jetpackRig);

    // 2. Magnet Floating Aura Rig
    this.magnetRig = new THREE.Group();
    this.magnetRig.position.set(0, 2.28, 0);
    this.magnetRig.visible = false;
    const magRed = applyCurvedWorld(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.45, metalness: 0.4, roughness: 0.3 })
    );
    const magSilver = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.18 }));
    const magArc = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.07, 10, 18, Math.PI), magRed);
    const tipL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.15, 0.14), magSilver);
    tipL.position.set(-0.24, -0.075, 0);
    const tipR = tipL.clone();
    tipR.position.x = 0.24;
    const auraRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.44, 0.02, 6, 20),
      applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.68 }))
    );
    auraRing.rotation.x = Math.PI / 2;
    this.magnetRig.add(magArc, tipL, tipR, auraRing);
    this.rig.add(this.magnetRig);

    // 3. Hoverboard under feet
    this.boardRig = new THREE.Group();
    this.boardRig.position.set(0, 0.22, 0);
    this.boardRig.visible = false;
    this.bodyRoot.add(this.boardRig);
    this.setBoard(boardId);
  }

  setCharacter(characterId, boardId) {
    this._buildCharacter(characterId);
    this._buildPowerupRigs(boardId);
  }

  setBoard(boardId) {
    if (this.boardRig.children.length > 0) {
      disposeHierarchy(this.boardRig);
      while (this.boardRig.children.length > 0) {
        this.boardRig.remove(this.boardRig.children[0]);
      }
    }
    const cfg = HOVERBOARDS.find((b) => b.id === boardId) || HOVERBOARDS[0];
    const deckMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: cfg.primary, roughness: 0.28, metalness: 0.45 }));
    const stripeMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: cfg.secondary, roughness: 0.3, metalness: 0.2 }));
    const trimMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.7 }));
    const glowMat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        color: cfg.glow,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.1, 1.88), deckMat);
    deck.castShadow = true;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 1.78), stripeMat);

    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.36, 0.1, 14), deckMat);
    nose.position.set(0, 0.03, -0.94);
    nose.rotation.x = 0.15;
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.36, 0.1, 14), deckMat);
    tail.position.set(0, 0.03, 0.94);
    tail.rotation.x = -0.15;

    const padGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.06, 12);
    const padF = new THREE.Mesh(padGeo, trimMat);
    padF.position.set(0, -0.06, -0.58);
    const padB = new THREE.Mesh(padGeo, trimMat);
    padB.position.set(0, -0.06, 0.58);

    const glowGeo = new THREE.CylinderGeometry(0.26, 0.36, 0.05, 14);
    const glowF = new THREE.Mesh(glowGeo, glowMat);
    glowF.position.set(0, -0.11, -0.58);
    const glowB = new THREE.Mesh(glowGeo, glowMat);
    glowB.position.set(0, -0.11, 0.58);

    this.boardRig.add(deck, stripe, nose, tail, padF, padB, glowF, glowB);
  }

  updateAnimation(dt, state) {
    this.animTime += dt;

    const {
      isPlaying,
      speed,
      isGrounded,
      isRolling,
      isJetpack,
      hasHoverboard,
      hasSneakers,
      hasMagnet,
      laneVelocity,
      groundY,
      playerY,
    } = state;

    // Soft contact shadow anchored to surface beneath runner
    const heightAboveGround = Math.max(0, playerY - groundY);
    this.shadowDisc.position.y = -heightAboveGround + 0.035;
    const sScale = Math.max(0.32, 1 - heightAboveGround * 0.075);
    this.shadowDisc.scale.set(sScale, sScale, 1);

    // Toggle Power-up visuals
    this.jetpackRig.visible = isJetpack;
    this.boardRig.visible = hasHoverboard && !isJetpack;
    for (const sg of this._superShoeGlows) sg.visible = hasSneakers;
    this.magnetRig.visible = hasMagnet;
    if (hasMagnet) {
      this.magnetRig.rotation.y += dt * 4.2;
      this.magnetRig.position.y = 2.28 + Math.sin(this.animTime * 8) * 0.09;
    }

    // Bank smoothly into lane switches
    const targetBank = THREE.MathUtils.clamp(-laneVelocity * 0.04, -0.34, 0.34);
    this.bodyRoot.rotation.z = THREE.MathUtils.lerp(this.bodyRoot.rotation.z, targetBank, Math.min(1, dt * 14));

    let stumbleZ = 0;
    if (this.stumbleTimer > 0) {
      this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
      stumbleZ = Math.sin(this.stumbleTimer * 35) * 0.24;
    }

    if (!isPlaying) {
      // Showcase pose on Main Menu — facing the camera with live skeletal breathing/idle!
      this.rig.position.set(0, 0, 0);
      this.rig.scale.set(1, 1, 1);
      this.rig.rotation.set(0, Math.PI + Math.sin(this.animTime * 1.4) * 0.22, 0);
      this._playAction('idle', 0.2);
      if (this.mixer) this.mixer.update(dt);
      return;
    }

    // Smoothly turn forward along -Z (or sideways surfing stance on Hoverboard)
    const targetYaw = hasHoverboard && !isJetpack ? 0.65 : 0;
    this.rig.rotation.y = THREE.MathUtils.lerp(this.rig.rotation.y, targetYaw, Math.min(1, dt * 12));

    if (isJetpack) {
      this.rig.position.y = 0.1 + Math.sin(this.animTime * 14) * 0.12;
      this.rig.rotation.x = -0.42;
      this.rig.rotation.z = stumbleZ;
      this.rig.scale.set(1, 1, 1);
      this._playAction('idle', 0.16);
      if (this.mixer) this.mixer.update(dt * 0.8);
      for (const fl of this.jetFlames) {
        fl.scale.set(0.9 + Math.random() * 0.22, 0.72 + Math.random() * 0.65, 0.9 + Math.random() * 0.22);
      }
      return;
    }

    if (isRolling) {
      this.rig.position.y = 0.04;
      this.rig.scale.set(1.04, 0.56, 1.04);
      this.rollVisualAngle = THREE.MathUtils.lerp(this.rollVisualAngle, 0.45, Math.min(1, dt * 16));
      this.rig.rotation.x = this.rollVisualAngle;
      this.rig.rotation.z = 0;
      this._playAction('roll', 0.08);
      if (this.mixer) this.mixer.update(dt * 1.4);
      return;
    }

    this.rig.scale.set(1, 1, 1);
    this.rollVisualAngle = 0;

    if (hasHoverboard) {
      const bob = Math.sin(this.animTime * 10) * 0.07;
      this.rig.position.y = 0.26 + bob;
      this.boardRig.position.y = 0.22 + bob;
      this.boardRig.rotation.z = targetBank * 0.65;
      this.rig.rotation.x = isGrounded ? 0.06 : -0.14;
      this.rig.rotation.z = stumbleZ;
      this._playAction('idle', 0.14);
      if (this.mixer) this.mixer.update(dt * 1.1);
      return;
    }

    if (!isGrounded) {
      this.rig.position.y = 0.05;
      this.rig.rotation.x = -0.14;
      this.rig.rotation.z = stumbleZ;
      this._playAction(this.isBotModel ? 'jump' : 'run', 0.1);
      if (this.mixer) this.mixer.update(dt * (this.isBotModel ? 1.15 : 0.42));
    } else {
      this.rig.position.y = 0;
      this.rig.rotation.x = 0.12;
      this.rig.rotation.z = stumbleZ;
      this._playAction('run', 0.12);
      // Scale skeletal run cycle naturally with forward speed!
      const runRate = THREE.MathUtils.clamp(speed / 16.5, 1.15, 2.55);
      if (this.mixer) this.mixer.update(dt * runRate);
    }
  }
}

// =============================================================================
// 2. CHASER ENTITY (Real Rigged GLB Inspector Guard + Galloping GLB Hound!)
// =============================================================================
export class ChaserEntity {
  constructor(models = null) {
    this.group = new THREE.Group();
    this.animTime = 0;
    this.distanceBehind = 3.2;

    this.guardMixer = null;
    this.guardActions = {};
    this.guardActive = null;

    this.dogMixer = null;
    this.dogActions = {};
    this.dogActive = null;

    const shadowMat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        map: getSoftShadowTexture(),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );

    // --- Rigged GLB Inspector Guard (`guard.glb` / Soldier) ---
    this.guard = new THREE.Group();
    const gShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 1.65), shadowMat);
    gShadow.rotation.x = -Math.PI / 2;
    gShadow.position.y = 0.035;
    this.group.add(gShadow);

    const guardCloned = cloneRiggedGLTF(models?.guard);
    if (guardCloned) {
      const { root, animations } = guardCloned;
      // Style as Transit Police Inspector (vibrant navy uniform + dark visor shades)
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const n = (obj.name || m.name || '').toLowerCase();
          if (n.includes('visor')) {
            m.color.setHex(0x142238);
            m.roughness = 0.2;
            m.metalness = 0.7;
          } else {
            m.color.setHex(0x3a6aa8);
            m.roughness = 0.58;
            m.metalness = 0.14;
          }
        }
      });

      // Soldier.glb faces -Z by default (forward down the track!)
      const { holder } = wrapAndNormalizeModel(root, 2.08, 0);
      holder.scale.set(1.12, 1.0, 1.12); // Sturdy Inspector silhouette
      this.guard.add(holder);

      // Attach Inspector Peaked Cap + Gold Emblem to head bone
      const headBone = findBoneByPattern(root, /head$/i) || findBoneByPattern(root, /head/i);
      if (headBone) {
        const cap = this._buildInspectorCap();
        attachToBoneMeterSpace(headBone, cap, [0, 0.13, 0]);
      }

      // Attach glowing metal flashlight to right hand
      const handR = findBoneByPattern(root, /right.*hand/i);
      if (handR) {
        const torch = this._buildFlashlight();
        attachToBoneMeterSpace(handR, torch, [0, 0.06, 0.08]);
      }

      this.guardMixer = new THREE.AnimationMixer(root);
      const idleClip = findClip(animations, ['Idle', 'idle']);
      const runClip = findClip(animations, ['Run', 'run', 'Walk']);
      if (idleClip) this.guardActions.idle = this.guardMixer.clipAction(idleClip);
      if (runClip) this.guardActions.run = this.guardMixer.clipAction(runClip);
      this._playGuard('idle', 0.01);
    }
    this.group.add(this.guard);

    // --- Rigged GLB Galloping Hound Dog (`hound.glb` / Fox) ---
    this.dog = new THREE.Group();
    this.dog.position.set(1.15, 0, 0.35);

    const dShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.45), shadowMat);
    dShadow.rotation.x = -Math.PI / 2;
    dShadow.position.set(1.15, 0.035, 0.35);
    this.group.add(dShadow);

    const dogCloned = cloneRiggedGLTF(models?.hound);
    if (dogCloned) {
      const { root, animations } = dogCloned;
      root.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m.roughness = 0.72;
          m.metalness = 0.05;
        }
      });

      // Fox.glb faces +Z in bind pose -> rotate PI to chase forward along -Z
      const { holder } = wrapAndNormalizeModel(root, 0.94, Math.PI);
      this.dog.add(holder);

      this.dogMixer = new THREE.AnimationMixer(root);
      const idleClip = findClip(animations, ['Survey', 'Walk']);
      const runClip = findClip(animations, ['Run', 'Walk']);
      if (idleClip) this.dogActions.idle = this.dogMixer.clipAction(idleClip);
      if (runClip) this.dogActions.run = this.dogMixer.clipAction(runClip);
      this._playDog('idle', 0.01);
    }
    this.group.add(this.dog);
  }

  _buildInspectorCap() {
    const g = new THREE.Group();
    const uniformMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1a355b, roughness: 0.55 }));
    const darkMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.3 }));
    const badgeMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xffca28, metalness: 0.88, roughness: 0.18 }));

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.145, 0.1, 14), uniformMat);
    crown.position.y = 0.06;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 14), darkMat);
    band.position.y = 0.01;
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.025, 0.15), darkMat);
    brim.position.set(0, -0.005, 0.14);
    brim.rotation.x = 0.14;
    const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.036), badgeMat);
    emblem.position.set(0, 0.06, 0.155);

    g.add(crown, band, brim, emblem);
    return g;
  }

  _buildFlashlight() {
    const g = new THREE.Group();
    const darkMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.7 }));
    const lensMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xfff8c4 }));

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.034, 0.36, 10), darkMat);
    body.rotation.x = Math.PI / 2;
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.042, 0.05, 10), lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.z = 0.19;
    g.add(body, lens);
    return g;
  }

  _playGuard(name, fade = 0.15) {
    if (this.guardActive === name || !this.guardActions[name]) return;
    const next = this.guardActions[name];
    const prev = this.guardActive ? this.guardActions[this.guardActive] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
    this.guardActive = name;
  }

  _playDog(name, fade = 0.15) {
    if (this.dogActive === name || !this.dogActions[name]) return;
    const next = this.dogActions[name];
    const prev = this.dogActive ? this.dogActions[this.dogActive] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
    this.dogActive = name;
  }

  update(dt, playerX, playerY, targetDist, speed, isPlaying) {
    this.animTime += dt;
    this.distanceBehind = THREE.MathUtils.lerp(this.distanceBehind, targetDist, Math.min(1, dt * 4.5));
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, playerX, Math.min(1, dt * 6));
    this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, Math.min(playerY, 0.05), Math.min(1, dt * 8));
    this.group.position.z = this.distanceBehind;

    this.group.visible = this.distanceBehind < 12.5;
    if (!this.group.visible) return;

    if (!isPlaying) {
      this.guard.rotation.y = 0.22;
      this.dog.rotation.y = 0.18;
      this._playGuard('idle', 0.2);
      this._playDog('idle', 0.2);
      if (this.guardMixer) this.guardMixer.update(dt);
      if (this.dogMixer) this.dogMixer.update(dt);
      return;
    }

    this.guard.rotation.y = THREE.MathUtils.lerp(this.guard.rotation.y, 0, Math.min(1, dt * 8));
    this.dog.rotation.y = THREE.MathUtils.lerp(this.dog.rotation.y, 0, Math.min(1, dt * 8));

    this._playGuard('run', 0.12);
    this._playDog('run', 0.12);

    const runRate = THREE.MathUtils.clamp(speed / 17.5, 1.1, 2.3);
    if (this.guardMixer) this.guardMixer.update(dt * runRate);
    if (this.dogMixer) this.dogMixer.update(dt * runRate * 1.25);
  }
}

// =============================================================================
// 3. SHARED OBSTACLE & COLLECTIBLE ASSET CACHE (Curved-World + Studio Art!)
// =============================================================================
const _textureAssetCache = new WeakMap();
let _commonAssets = null;

function getCommonAssets() {
  if (_commonAssets) return _commonAssets;

  // Minted beveled gold coin via LatheGeometry
  const coinPts = [
    new THREE.Vector2(0.0, -0.042),
    new THREE.Vector2(0.32, -0.042),
    new THREE.Vector2(0.36, -0.07),
    new THREE.Vector2(0.43, -0.07),
    new THREE.Vector2(0.46, -0.036),
    new THREE.Vector2(0.46, 0.036),
    new THREE.Vector2(0.43, 0.07),
    new THREE.Vector2(0.36, 0.07),
    new THREE.Vector2(0.32, 0.042),
    new THREE.Vector2(0.0, 0.042),
  ];
  const coinGeo = new THREE.LatheGeometry(coinPts, 20);
  coinGeo.rotateX(Math.PI / 2);

  const coinMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      color: 0xffd738,
      emissive: 0xd97706,
      emissiveIntensity: 0.34,
      metalness: 0.88,
      roughness: 0.16,
    })
  );

  // Shared Power-up geometries & Curved-World materials
  const powerupRingGeo = new THREE.TorusGeometry(0.68, 0.055, 10, 24);
  const powerupAuraGeo = new THREE.TorusGeometry(0.82, 0.022, 8, 24);
  const powerupPalette = {
    jetpack: 0xff5733,
    magnet: 0xef4444,
    sneakers: 0x10b981,
    multiplier: 0xfbbf24,
    hoverboard: 0x38bdf8,
  };
  const powerupRingMats = {};
  const powerupAuraMats = {};
  for (const [k, hex] of Object.entries(powerupPalette)) {
    powerupRingMats[k] = applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.8,
        metalness: 0.5,
        roughness: 0.22,
      })
    );
    powerupAuraMats[k] = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
  }

  _commonAssets = {
    coinGeo,
    coinMat,
    powerupRingGeo,
    powerupAuraGeo,
    powerupRingMats,
    powerupAuraMats,
    puGeos: {
      jetTank: new THREE.CapsuleGeometry(0.16, 0.46, 6, 10),
      jetNozzle: new THREE.CylinderGeometry(0.11, 0.15, 0.14, 10),
      magArc: new THREE.TorusGeometry(0.32, 0.1, 10, 18, Math.PI),
      magTip: new THREE.BoxGeometry(0.2, 0.19, 0.2),
      shoeSole: new THREE.BoxGeometry(0.46, 0.18, 0.76),
      shoeTop: new THREE.CapsuleGeometry(0.18, 0.22, 6, 10),
      star: new THREE.OctahedronGeometry(0.44),
      board: new THREE.BoxGeometry(0.42, 0.09, 1.04),
      boardTip: new THREE.CylinderGeometry(0.21, 0.21, 0.09, 12),
    },
    puMats: {
      jetpack: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xff5733, emissive: 0x991b1b, emissiveIntensity: 0.38, metalness: 0.55, roughness: 0.25 })),
      nozzle: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.8, roughness: 0.25 })),
      magnet: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.38, metalness: 0.45, roughness: 0.3 })),
      silver: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.18 })),
      sneakerMain: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x047857, emissiveIntensity: 0.42, roughness: 0.35 })),
      sneakerTrim: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.4 })),
      multiplier: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xb45309, emissiveIntensity: 0.52, metalness: 0.85, roughness: 0.16 })),
      hoverboard: applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.48, metalness: 0.55, roughness: 0.22 })),
    },
  };
  return _commonAssets;
}

function getTextureAssets(textures) {
  if (_textureAssetCache.has(textures)) return _textureAssetCache.get(textures);

  const W = PHYSICS.trainWidth;
  const H = PHYSICS.trainHeight;
  const L = PHYSICS.trainLength;
  const rLen = PHYSICS.rampLength;

  // --- Shared Studio-Art Curved-World Train Materials ---
  const sideMats = textures.trainSides.map((tex) =>
    applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.46,
        metalness: 0.14,
        emissive: new THREE.Color(0xffe7b3),
        emissiveMap: textures.trainSideEmissive || null,
        emissiveIntensity: 0.22,
      })
    )
  );

  const frontMats = textures.trainFronts.map((tex) =>
    applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.42,
        metalness: 0.14,
        emissive: new THREE.Color(0xfff4c2),
        emissiveMap: textures.trainFrontEmissive || null,
        emissiveIntensity: 0.32,
      })
    )
  );

  const roofMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.trainRoof,
      bumpMap: textures.trainRoofBump || null,
      bumpScale: 0.04,
      roughness: 0.5,
      metalness: 0.32,
    })
  );

  const bottomMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.3 }));
  const bogieMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x26303d, roughness: 0.62, metalness: 0.65 }));
  const wheelMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x9aa8b8, roughness: 0.28, metalness: 0.88 }));
  const steelTrimMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xc2d0de, roughness: 0.32, metalness: 0.72 }));
  const rubberMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.86, metalness: 0.08 }));
  const acBodyMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x9aa9b8, roughness: 0.48, metalness: 0.45 }));
  const acGrilleMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x2a3646, roughness: 0.7, metalness: 0.35 }));
  const redMarkerMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));

  const hlMovingMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xfffce0 }));
  const hlStaticMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xffe484 }));

  const beamMatMoving = applyCurvedWorld(
    new THREE.MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const beamMatStatic = applyCurvedWorld(
    new THREE.MeshBasicMaterial({
      color: 0xffe994,
      transparent: true,
      opacity: 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Curved camera-facing headlight flare plane (curves cleanly with distant trains!)
  const hlFlareMat = textures.glowSprite
    ? applyCurvedWorld(
        new THREE.MeshBasicMaterial({
          map: textures.glowSprite,
          color: 0xfff2ba,
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    : null;

  // --- Subdivided Train Geometries (Z-subdivided so long trains curve smoothly!) ---
  const mainBodyH = H - 0.42;
  const bodyGeo = new THREE.BoxGeometry(W, mainBodyH, L, 1, 1, 8);
  const roofBevelGeo = new THREE.CylinderGeometry(0.18, 0.18, L - 0.06, 8, 8);
  roofBevelGeo.rotateX(Math.PI / 2);
  const roofCrownGeo = new THREE.BoxGeometry(W - 0.36, 0.18, L - 0.04, 1, 1, 8);
  const browGeo = new THREE.CylinderGeometry(0.17, 0.17, W - 0.32, 8);
  browGeo.rotateZ(Math.PI / 2);

  const acPodGeo = new THREE.BoxGeometry(1.48, 0.14, 2.35);
  const acVentGeo = new THREE.BoxGeometry(1.18, 0.04, 1.85);

  const bogieFrameGeo = new THREE.BoxGeometry(W * 0.78, 0.34, 2.55);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.14, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const axleGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.85, 8);
  axleGeo.rotateZ(Math.PI / 2);
  const underBoxGeo = new THREE.BoxGeometry(W * 0.68, 0.38, 3.6);

  const bumperGeo = new THREE.BoxGeometry(W + 0.08, 0.28, 0.2);
  const couplerGeo = new THREE.BoxGeometry(0.38, 0.26, 0.52);
  const couplerHeadGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.18, 8);
  couplerHeadGeo.rotateX(Math.PI / 2);
  const grabRailGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.15, 6);
  const hlGeo = new THREE.CircleGeometry(0.17, 12);
  const hlFlareGeo = new THREE.PlaneGeometry(1.4, 1.4);
  const markerGeo = new THREE.BoxGeometry(0.16, 0.1, 0.07);

  const beamGeoMoving = new THREE.ConeGeometry(1.85, 12.5, 12, 4, true);
  beamGeoMoving.rotateX(Math.PI / 2);
  const beamGeoStatic = new THREE.ConeGeometry(1.1, 6.4, 10, 3, true);
  beamGeoStatic.rotateX(Math.PI / 2);

  // Subdivided Climbable Ramp Geometry (so ramp bends smoothly on the Curved-World horizon!)
  const rampGeo = new THREE.BufferGeometry();
  const hw = W * 0.48;
  const rSteps = 6;
  const posList = [];
  const uvList = [];
  for (let s = 0; s < rSteps; s++) {
    const t0 = s / rSteps;
    const t1 = (s + 1) / rSteps;
    const z0 = rLen * (1 - t0);
    const z1 = rLen * (1 - t1);
    const y0 = 0.06 + (H - 0.06) * t0;
    const y1 = 0.06 + (H - 0.06) * t1;
    // Top sloped quad (2 tris)
    posList.push(-hw, y0, z0, hw, y0, z0, hw, y1, z1);
    uvList.push(0, t0, 1, t0, 1, t1);
    posList.push(-hw, y0, z0, hw, y1, z1, -hw, y1, z1);
    uvList.push(0, t0, 1, t1, 0, t1);
    // Left side wedge
    posList.push(-hw, 0, z0, -hw, y0, z0, -hw, y1, z1);
    uvList.push(t0, 0, t0, t0, t1, t1);
    posList.push(-hw, 0, z0, -hw, y1, z1, -hw, 0, z1);
    uvList.push(t0, 0, t1, t1, t1, 0);
    // Right side wedge
    posList.push(hw, 0, z0, hw, y1, z1, hw, y0, z0);
    uvList.push(t0, 0, t1, t1, t0, t0);
    posList.push(hw, 0, z0, hw, 0, z1, hw, y1, z1);
    uvList.push(t0, 0, t1, 0, t1, t1);
  }
  rampGeo.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
  rampGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvList, 2));
  rampGeo.computeVertexNormals();

  const rampMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.ramp,
      bumpMap: textures.rampBump || null,
      bumpScale: 0.045,
      roughness: 0.52,
      metalness: 0.28,
      side: THREE.DoubleSide,
    })
  );

  const rampCurbLen = Math.hypot(rLen, H - 0.06);
  const rampCurbGeo = new THREE.BoxGeometry(0.12, 0.18, rampCurbLen, 1, 1, 6);
  const rampCurbMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xff7a18, roughness: 0.45, metalness: 0.25 }));

  // --- Shared Low & High Barrier Assets ---
  const barrierPostMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x3b4754, roughness: 0.42, metalness: 0.75 }));
  const barrierFootMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x64707d, roughness: 0.85, metalness: 0.1 }));
  const barrierRedMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.barrierRed,
      roughness: 0.48,
      metalness: 0.16,
    })
  );
  const barrierYellowMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.barrierYellow,
      roughness: 0.46,
      metalness: 0.16,
    })
  );
  const amberLampMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0xff9f1c,
      emissiveIntensity: 1.25,
      roughness: 0.22,
    })
  );
  const redLampMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.2,
      roughness: 0.22,
    })
  );

  const assets = {
    sideMats,
    frontMats,
    roofMat,
    bottomMat,
    bogieMat,
    wheelMat,
    steelTrimMat,
    rubberMat,
    acBodyMat,
    acGrilleMat,
    redMarkerMat,
    hlMovingMat,
    hlStaticMat,
    beamMatMoving,
    beamMatStatic,
    hlFlareMat,
    bodyGeo,
    mainBodyH,
    roofBevelGeo,
    roofCrownGeo,
    browGeo,
    acPodGeo,
    acVentGeo,
    bogieFrameGeo,
    wheelGeo,
    axleGeo,
    underBoxGeo,
    bumperGeo,
    couplerGeo,
    couplerHeadGeo,
    grabRailGeo,
    hlGeo,
    hlFlareGeo,
    markerGeo,
    beamGeoMoving,
    beamGeoStatic,
    rampGeo,
    rampMat,
    rampCurbGeo,
    rampCurbMat,
    rampSlopeAngle: Math.atan2(H - 0.06, rLen),
    barrierPostMat,
    barrierFootMat,
    barrierRedMat,
    barrierYellowMat,
    amberLampMat,
    redLampMat,
    lowLegGeo: new THREE.BoxGeometry(0.14, 1.24, 0.14),
    lowFootGeo: new THREE.BoxGeometry(0.28, 0.08, 0.68),
    lowBoardGeo: new THREE.BoxGeometry(2.58, 0.62, 0.16),
    beaconGeo: new THREE.CylinderGeometry(0.08, 0.09, 0.16, 10),
    highPostGeo: new THREE.BoxGeometry(0.2, 3.08, 0.2),
    highFootGeo: new THREE.BoxGeometry(0.46, 0.22, 0.56),
    highBoardGeo: new THREE.BoxGeometry(2.68, 1.32, 0.22),
    highTopRailGeo: new THREE.BoxGeometry(2.68, 0.12, 0.26),
  };

  _textureAssetCache.set(textures, assets);
  return assets;
}

// --- Obstacle & Collectible Mesh Builders ---

export function createTrainMesh(textures, variantIdx, { hasRamp = false, isMoving = false } = {}) {
  const A = getTextureAssets(textures);
  const group = new THREE.Group();
  const idx = variantIdx % A.sideMats.length;
  const W = PHYSICS.trainWidth;
  const H = PHYSICS.trainHeight;
  const L = PHYSICS.trainLength;

  const sideMat = A.sideMats[idx];
  const frontMat = A.frontMats[idx];
  const materials = [sideMat, sideMat, A.roofMat, A.bottomMat, frontMat, frontMat];

  // 1. Main Studio-Painted Subway Car Body
  const body = new THREE.Mesh(A.bodyGeo, materials);
  body.position.y = 0.24 + A.mainBodyH * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 2. Rounded Upper Roofline + Front & Rear Roof Brow
  const roofCrown = new THREE.Mesh(A.roofCrownGeo, A.roofMat);
  roofCrown.position.y = H - 0.09;
  roofCrown.receiveShadow = true;
  group.add(roofCrown);

  for (const sx of [-1, 1]) {
    const bevel = new THREE.Mesh(A.roofBevelGeo, A.steelTrimMat);
    bevel.position.set(sx * (W * 0.5 - 0.17), H - 0.18, 0);
    group.add(bevel);
  }
  for (const sz of [-1, 1]) {
    const brow = new THREE.Mesh(A.browGeo, A.steelTrimMat);
    brow.position.set(0, H - 0.18, sz * (L * 0.5 - 0.16));
    group.add(brow);
  }

  // 3. Low-Profile Rooftop HVAC Units
  for (const acZ of [-3.6, 3.4]) {
    const ac = new THREE.Mesh(A.acPodGeo, A.acBodyMat);
    ac.position.set(0, H + 0.06, acZ);
    const vent = new THREE.Mesh(A.acVentGeo, A.acGrilleMat);
    vent.position.set(0, H + 0.135, acZ);
    group.add(ac, vent);
  }

  // 4. 3D Bogies, Axles & Steel Wheels
  for (const bz of [-4.5, 4.5]) {
    const bogie = new THREE.Mesh(A.bogieFrameGeo, A.bogieMat);
    bogie.position.set(0, 0.36, bz);
    group.add(bogie);

    for (const wz of [-0.82, 0.82]) {
      const axle = new THREE.Mesh(A.axleGeo, A.bogieMat);
      axle.position.set(0, 0.36, bz + wz);
      group.add(axle);

      for (const wx of [-0.82, 0.82]) {
        const wheel = new THREE.Mesh(A.wheelGeo, A.wheelMat);
        wheel.position.set(wx, 0.36, bz + wz);
        group.add(wheel);
      }
    }
  }
  const underBox = new THREE.Mesh(A.underBoxGeo, A.bogieMat);
  underBox.position.set(0, 0.38, 0);
  group.add(underBox);

  // 5. Front & Rear Bumpers, Coupler & Stainless Grab Rails (preserving clean studio front art!)
  for (const dir of [1, -1]) {
    const endZ = dir * (L * 0.5);
    const bumper = new THREE.Mesh(A.bumperGeo, A.rubberMat);
    bumper.position.set(0, 0.36, endZ + dir * 0.08);
    group.add(bumper);

    const coupler = new THREE.Mesh(A.couplerGeo, A.bogieMat);
    coupler.position.set(0, 0.38, endZ + dir * 0.25);
    const couplerHead = new THREE.Mesh(A.couplerHeadGeo, A.steelTrimMat);
    couplerHead.position.set(0, 0.38, endZ + dir * 0.5);
    group.add(coupler, couplerHead);

    for (const sx of [-1, 1]) {
      const rail = new THREE.Mesh(A.grabRailGeo, A.steelTrimMat);
      rail.position.set(sx * (W * 0.5 - 0.06), 1.65, endZ + dir * 0.05);
      group.add(rail);
    }
  }

  // 6. Glowing Front Headlight Flares & Volumetric Beams (+Z toward player)
  const hlMat = isMoving ? A.hlMovingMat : A.hlStaticMat;
  for (const sx of [-0.74, 0.74]) {
    const hl = new THREE.Mesh(A.hlGeo, hlMat);
    hl.position.set(sx, 0.94, L * 0.5 + 0.03);
    group.add(hl);

    if (A.hlFlareMat && !hasRamp) {
      const flare = new THREE.Mesh(A.hlFlareGeo, A.hlFlareMat);
      flare.position.set(sx, 0.94, L * 0.5 + 0.14);
      const fs = isMoving ? 1.25 : 0.78;
      flare.scale.set(fs, fs, 1);
      group.add(flare);
    }

    const marker = new THREE.Mesh(A.markerGeo, A.redMarkerMat);
    marker.position.set(sx * 1.38, 2.94, L * 0.5 + 0.04);
    group.add(marker);
  }

  const beamMat = isMoving ? A.beamMatMoving : A.beamMatStatic;
  if (!hasRamp) {
    const beam = new THREE.Mesh(isMoving ? A.beamGeoMoving : A.beamGeoStatic, beamMat);
    beam.position.set(0, 0.94, L * 0.5 + (isMoving ? 6.2 : 3.2));
    group.add(beam);
  }

  // 7. Optional Climbable Chevron Ramp attached to +Z front
  if (hasRamp) {
    const rampMesh = new THREE.Mesh(A.rampGeo, A.rampMat);
    rampMesh.position.z = L * 0.5;
    rampMesh.receiveShadow = true;
    rampMesh.castShadow = true;
    group.add(rampMesh);

    for (const sx of [-1, 1]) {
      const curb = new THREE.Mesh(A.rampCurbGeo, A.rampCurbMat);
      curb.position.set(sx * (W * 0.48 - 0.04), (H + 0.06) * 0.5 + 0.06, L * 0.5 + PHYSICS.rampLength * 0.5);
      curb.rotation.x = A.rampSlopeAngle;
      group.add(curb);
    }
  }

  return { group, beamMat, frontMat };
}

export function createLowBarrierMesh(textures) {
  const A = getTextureAssets(textures);
  const group = new THREE.Group();

  for (const sx of [-1.05, 1.05]) {
    const legF = new THREE.Mesh(A.lowLegGeo, A.barrierPostMat);
    legF.position.set(sx, 0.62, 0.14);
    legF.rotation.x = -0.18;
    legF.castShadow = true;

    const legB = new THREE.Mesh(A.lowLegGeo, A.barrierPostMat);
    legB.position.set(sx, 0.62, -0.14);
    legB.rotation.x = 0.18;

    const foot = new THREE.Mesh(A.lowFootGeo, A.barrierFootMat);
    foot.position.set(sx, 0.04, 0);

    const beacon = new THREE.Mesh(A.beaconGeo, A.amberLampMat);
    beacon.position.set(sx, 1.34, 0);

    group.add(legF, legB, foot, beacon);
  }

  const board = new THREE.Mesh(A.lowBoardGeo, A.barrierRedMat);
  board.position.y = 0.96;
  board.castShadow = true;
  board.receiveShadow = true;
  group.add(board);

  return group;
}

export function createHighBarrierMesh(textures) {
  const A = getTextureAssets(textures);
  const group = new THREE.Group();

  for (const sx of [-1.22, 1.22]) {
    const post = new THREE.Mesh(A.highPostGeo, A.barrierPostMat);
    post.position.set(sx, 1.54, 0);
    post.castShadow = true;

    const foot = new THREE.Mesh(A.highFootGeo, A.barrierFootMat);
    foot.position.set(sx, 0.11, 0);

    const lamp = new THREE.Mesh(A.beaconGeo, A.redLampMat);
    lamp.position.set(sx, 3.16, 0);

    group.add(post, foot, lamp);
  }

  const panel = new THREE.Mesh(A.highBoardGeo, A.barrierYellowMat);
  panel.position.y = 2.12;
  panel.castShadow = true;
  panel.receiveShadow = true;

  const topRail = new THREE.Mesh(A.highTopRailGeo, A.barrierPostMat);
  topRail.position.y = 2.82;

  group.add(panel, topRail);
  return group;
}

export function createCoinMesh() {
  const C = getCommonAssets();
  const mesh = new THREE.Mesh(C.coinGeo, C.coinMat);
  mesh.castShadow = false;
  return mesh;
}

export function createPowerupMesh(type) {
  const C = getCommonAssets();
  const group = new THREE.Group();

  const ringMat = C.powerupRingMats[type] || C.powerupRingMats.multiplier;
  const auraMat = C.powerupAuraMats[type] || C.powerupAuraMats.multiplier;

  const ring = new THREE.Mesh(C.powerupRingGeo, ringMat);
  const aura = new THREE.Mesh(C.powerupAuraGeo, auraMat);
  group.add(ring, aura);

  if (type === 'jetpack') {
    for (const sx of [-0.2, 0.2]) {
      const tank = new THREE.Mesh(C.puGeos.jetTank, C.puMats.jetpack);
      tank.position.x = sx;
      const nozzle = new THREE.Mesh(C.puGeos.jetNozzle, C.puMats.nozzle);
      nozzle.position.set(sx, -0.34, 0);
      group.add(tank, nozzle);
    }
  } else if (type === 'magnet') {
    const arc = new THREE.Mesh(C.puGeos.magArc, C.puMats.magnet);
    const tipL = new THREE.Mesh(C.puGeos.magTip, C.puMats.silver);
    tipL.position.set(-0.32, -0.1, 0);
    const tipR = new THREE.Mesh(C.puGeos.magTip, C.puMats.silver);
    tipR.position.set(0.32, -0.1, 0);
    group.add(arc, tipL, tipR);
  } else if (type === 'sneakers') {
    const sole = new THREE.Mesh(C.puGeos.shoeSole, C.puMats.sneakerMain);
    sole.position.y = -0.06;
    const top = new THREE.Mesh(C.puGeos.shoeTop, C.puMats.sneakerTrim);
    top.position.set(0, 0.14, 0.08);
    group.add(sole, top);
  } else if (type === 'multiplier') {
    const star = new THREE.Mesh(C.puGeos.star, C.puMats.multiplier);
    group.add(star);
  } else if (type === 'hoverboard') {
    const board = new THREE.Group();
    const deck = new THREE.Mesh(C.puGeos.board, C.puMats.hoverboard);
    const nose = new THREE.Mesh(C.puGeos.boardTip, C.puMats.hoverboard);
    nose.position.z = -0.52;
    const tail = new THREE.Mesh(C.puGeos.boardTip, C.puMats.hoverboard);
    tail.position.z = 0.52;
    board.add(deck, nose, tail);
    board.rotation.x = 0.42;
    group.add(board);
  }

  return group;
}

// =============================================================================
// 4. LEAK-FREE POOLED 3D PARTICLE & SHOCKWAVE SYSTEM (Curved-World!)
// =============================================================================
export class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.shockwaves = [];
    this._matCache = new Map();
    this._meshPool = [];

    this.sparkGeo = new THREE.OctahedronGeometry(0.12, 0);
    this.ringGeo = new THREE.RingGeometry(0.55, 1.15, 28);
  }

  _getParticleMat(color) {
    const key = typeof color === 'number' ? color : new THREE.Color(color).getHex();
    let mat = this._matCache.get(key);
    if (!mat) {
      mat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: key }));
      this._matCache.set(key, mat);
    }
    return mat;
  }

  burst(pos, color, count = 10, speed = 7) {
    const mat = this._getParticleMat(color);
    for (let i = 0; i < count; i++) {
      let m;
      if (this._meshPool.length > 0) {
        m = this._meshPool.pop();
        m.material = mat;
        m.visible = true;
      } else {
        m = new THREE.Mesh(this.sparkGeo, mat);
      }
      m.position.copy(pos);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const baseScale = 0.65 + Math.random() * 0.8;
      m.scale.setScalar(baseScale);

      const vx = (Math.random() - 0.5) * speed;
      const vy = Math.random() * speed * 0.85 + 1.5;
      const vz = (Math.random() - 0.5) * speed;
      const maxLife = 0.42 + Math.random() * 0.28;
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx,
        vy,
        vz,
        spinX: (Math.random() - 0.5) * 14,
        spinY: (Math.random() - 0.5) * 14,
        baseScale,
        life: maxLife,
        maxLife,
      });
    }
  }

  spawnShockwave(pos, color = 0x38bdf8) {
    const mat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const ring = new THREE.Mesh(this.ringGeo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.45, pos.z);
    this.scene.add(ring);
    this.shockwaves.push({ mesh: ring, mat, life: 0.48, maxLife: 0.48 });
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.visible = false;
        if (this._meshPool.length < 180) this._meshPool.push(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 19 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.spinX * dt;
      p.mesh.rotation.y += p.spinY * dt;
      const s = Math.max(0.01, (p.life / p.maxLife) * p.baseScale);
      p.mesh.scale.setScalar(s);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.scene.remove(sw.mesh);
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const prog = 1 - sw.life / sw.maxLife;
      const eased = 1 - (1 - prog) * (1 - prog);
      const s = 1 + eased * 10.5;
      sw.mesh.scale.set(s, s, 1);
      sw.mat.opacity = (1 - prog) * 0.9;
    }
  }

  clear() {
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mesh.visible = false;
      if (this._meshPool.length < 180) this._meshPool.push(p.mesh);
    }
    for (const s of this.shockwaves) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    this.particles = [];
    this.shockwaves = [];
  }

  dispose() {
    this.clear();
    this.sparkGeo.dispose();
    this.ringGeo.dispose();
    for (const m of this._matCache.values()) m.dispose();
    this._matCache.clear();
    this._meshPool = [];
  }
}
