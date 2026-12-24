import * as THREE from 'three';
import { CHARACTERS, HOVERBOARDS, PHYSICS } from './config.js';
import { applyCurvedWorld } from './curvedWorld.js';
import { createRiggedAnimator, prepareRiggedGLB } from './models.js';

// --- Shared Soft Ground Contact Shadow Texture ---
let _softShadowTex = null;
function getSoftShadowTexture() {
  if (_softShadowTex) return _softShadowTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(24,18,12,0.58)');
  g.addColorStop(0.5, 'rgba(24,18,12,0.28)');
  g.addColorStop(1, 'rgba(24,18,12,0)');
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

// =============================================================================
// 1. RUNNER ENTITY (Rigged GLB Ready for All Characters + Pixar Procedural Fallback)
// =============================================================================
export class RunnerEntity {
  constructor(characterId = 'jake', boardId = 'classic', models = null, textures = null) {
    this.models = models;
    this.textures = textures;
    this.group = new THREE.Group();
    this.bodyRoot = new THREE.Group();
    this.group.add(this.bodyRoot);

    this.runPhase = 0;
    this.animTime = 0;
    this.rollVisualAngle = 0;
    this.stumbleTimer = 0;

    this.animator = null;
    this.useGLB = false;

    this._buildCharacter(characterId);
    this._buildPowerupRigs(boardId);
  }

  _buildCharacter(characterId) {
    if (this.animator) {
      this.animator.dispose();
      this.animator = null;
    }
    this.useGLB = false;
    this._superShoeGlows = [];

    if (this.bodyRoot.children.length > 0) {
      disposeHierarchy(this.bodyRoot);
      while (this.bodyRoot.children.length > 0) {
        this.bodyRoot.remove(this.bodyRoot.children[0]);
      }
    }

    const cfg = CHARACTERS.find((c) => c.id === characterId) || CHARACTERS[0];
    const C = cfg.colors;

    // Grounded soft radial blob shadow tracking track & train roof height below player
    const shadowMat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        map: this.textures?.shadowBlob || getSoftShadowTexture(),
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );
    this.shadowMat = shadowMat;
    this.shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.55), shadowMat);
    this.shadowDisc.rotation.x = -Math.PI / 2;
    this.shadowDisc.position.y = 0.04;
    this.shadowDisc.renderOrder = 2;
    this.bodyRoot.add(this.shadowDisc);

    // Character rig pivot
    this.rig = new THREE.Group();
    this.bodyRoot.add(this.rig);

    // Automatically load rigged `.glb` if configured for this character (Jake, Yutani, etc.)
    const gltf = this.models?.[characterId] || null;
    if (gltf) {
      const hoodieCol = new THREE.Color(C.hoodie);
      const pantsCol = new THREE.Color(C.pants);
      const accentCol = new THREE.Color(C.hat);

      const prepared = prepareRiggedGLB(gltf, {
        targetHeight: 1.9,
        yawOffset: Math.PI,
        castShadow: true,
        receiveShadow: true,
        onMaterial: (m) => {
          // Preserve original albedo textures on textured custom Pixar `.glb` characters
          if (m.map) return;
          const mName = (m.name || '').toLowerCase();
          if (mName.includes('main') || mName.includes('highlimbs') || mName.includes('surface')) {
            m.color.copy(hoodieCol);
            m.roughness = 0.42;
            m.metalness = 0.08;
          } else if (mName.includes('joints')) {
            m.color.copy(accentCol);
            m.roughness = 0.45;
            m.metalness = 0.12;
          } else if (mName.includes('grey') || mName.includes('gray')) {
            m.color.copy(pantsCol);
            m.roughness = 0.48;
          }
        },
      });

      if (prepared) {
        this.useGLB = true;
        this.rig.add(prepared.holder);
        this.animator = createRiggedAnimator(prepared.root, prepared.animations);
        this.animator.play('idle', 0.01);
        return;
      }
    }

    // --- Pixar / Subway Surfers Sculpted Character (Matching photo-3.jpg!) ---
    this.rig.position.y = 0.9;

    const hoodieMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.hoodie, roughness: 0.65, metalness: 0.04 }));
    const trimWhiteMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 }));
    const pantsMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.pants, roughness: 0.78, metalness: 0.04 }));
    const shoeMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.shoes, roughness: 0.45, metalness: 0.08 }));
    const soleMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }));
    const skinMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.skin, roughness: 0.62 }));
    const hairMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x3b2214, roughness: 0.78 }));
    const hatMat = applyCurvedWorld(
      new THREE.MeshStandardMaterial({ color: C.hat, roughness: 0.5, metalness: cfg.hatType === 'crown' ? 0.82 : 0.05 })
    );
    const accentMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: C.accent, roughness: 0.42, metalness: 0.1 }));
    const packMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x364152, roughness: 0.68 }));
    const strapMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72 }));
    const metalMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.85 }));

    // Sculpted Hoodie Torso + White Hem Band + Kangaroo Pocket + Drawstrings (photo-3.jpg!)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.34, 10, 16), hoodieMat);
    torso.scale.set(1.16, 1.0, 0.82);
    torso.position.y = 0.36;
    torso.castShadow = true;
    this.rig.add(torso);

    // Crisp white hoodie hem waistband
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.248, 0.09, 14), trimWhiteMat);
    hem.scale.set(1.14, 1, 0.82);
    hem.position.y = 0.09;
    this.rig.add(hem);

    // Front kangaroo hoodie pocket
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.17, 0.08), hoodieMat);
    pocket.position.set(0, 0.22, -0.19);
    this.rig.add(pocket);

    // Hoodie white drawstrings on front chest
    for (const sx of [-0.06, 0.06]) {
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.19, 6), trimWhiteMat);
      str.position.set(sx, 0.52, -0.2);
      this.rig.add(str);
    }

    // Folded soft hoodie hood & collar around neck
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.062, 10, 16), hoodieMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.68, 0.01);
    const hoodBack = new THREE.Mesh(new THREE.SphereGeometry(0.21, 12, 10), hoodieMat);
    hoodBack.scale.set(1.18, 0.72, 0.88);
    hoodBack.position.set(0, 0.65, 0.17);
    hoodBack.castShadow = true;
    this.rig.add(collar, hoodBack);

    // Detailed Charcoal Backpack + Shoulder Straps + Rainbow Spray Can (photo-3.jpg Back View!)
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.44, 0.22), packMat);
    pack.position.set(0, 0.39, 0.26);
    pack.castShadow = true;
    const packTop = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.22, 12), packMat);
    packTop.rotation.x = Math.PI / 2;
    packTop.scale.set(1, 1, 0.55);
    packTop.position.set(0, 0.56, 0.26);
    const packPocket = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.19, 0.09), strapMat);
    packPocket.position.set(0, 0.27, 0.37);
    // Dual front backpack straps
    for (const sx of [-0.18, 0.18]) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.44, 0.38), strapMat);
      st.position.set(sx, 0.44, 0.04);
      this.rig.add(st);
    }
    // Colorful rainbow spray-paint can in side pocket (photo-3.jpg!)
    const canLower = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.11, 10), applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xffd43b, roughness: 0.3 })));
    canLower.position.set(0.22, 0.3, 0.27);
    const canUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.11, 10), applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xec4899, roughness: 0.3 })));
    canUpper.position.set(0.22, 0.41, 0.27);
    const canCap = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.045, 0.05, 8), metalMat);
    canCap.position.set(0.22, 0.49, 0.27);
    this.rig.add(pack, packTop, packPocket, canLower, canUpper, canCap);

    // Pelvis / Jean Waist
    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.16, 12), pantsMat);
    pelvis.scale.set(1.12, 1, 0.8);
    pelvis.position.y = 0.01;
    this.rig.add(pelvis);

    // --- Expressive Oversized Pixar Cartoon Head (photo-3.jpg!) ---
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.105, 0.14, 10), skinMat);
    neck.position.y = 0.74;
    this.rig.add(neck);

    this.headGroup = new THREE.Group();
    this.headGroup.position.y = 0.99;
    this.rig.add(this.headGroup);

    const faceTex = this.textures?.createRunnerFaceTexture?.(C.skin) || null;
    const headMat = applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        map: faceTex,
        color: faceTex ? 0xffffff : C.skin,
        roughness: 0.58,
      })
    );
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.285, 22, 18), headMat);
    head.rotation.y = Math.PI / 2; // Align u=0.5 Pixar painted face straight toward -Z!
    head.scale.set(0.98, 1.03, 0.96);
    head.castShadow = true;
    this.headGroup.add(head);

    // Cute 3D Pixar button nose + ears
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), skinMat);
    nose.position.set(0, -0.02, -0.275);
    nose.scale.set(1.0, 0.85, 0.9);
    const earGeo = new THREE.SphereGeometry(0.058, 8, 6);
    const earL = new THREE.Mesh(earGeo, skinMat);
    earL.position.set(-0.27, -0.01, 0.01);
    const earR = earL.clone();
    earR.position.x = 0.27;
    this.headGroup.add(nose, earL, earR);

    // Sculpted dark brown hair back + spiky front fringe peeking under cap (photo-3.jpg!)
    const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.292, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65), hairMat);
    hairBack.position.set(0, 0.03, 0.03);
    this.headGroup.add(hairBack);

    const spikeGeo = new THREE.ConeGeometry(0.055, 0.16, 7);
    for (const [sx, sy, sz, rx, rz] of [
      [-0.1, 0.2, -0.22, -0.45, 0.35],
      [0.0, 0.22, -0.24, -0.5, 0.05],
      [0.11, 0.19, -0.21, -0.42, -0.35],
    ]) {
      const sp = new THREE.Mesh(spikeGeo, hairMat);
      sp.position.set(sx, sy, sz);
      sp.rotation.set(rx, 0, rz);
      this.headGroup.add(sp);
    }

    // Character-specific headwear (Red Backward Cap for Jake — photo-3.jpg!)
    if (cfg.hatType === 'cap') {
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.295, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), hatMat);
      crown.position.set(0, 0.055, 0.01);
      crown.castShadow = true;
      const brim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.23, 0.26, 0.045, 14, 1, false, -Math.PI * 0.45, Math.PI * 0.9),
        hatMat
      );
      brim.position.set(0, 0.07, 0.18); // Backward cap brim!
      brim.rotation.x = 0.18;
      const capBtn = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), hatMat);
      capBtn.position.set(0, 0.355, 0.01);
      const strapArc = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.04), strapMat);
      strapArc.position.set(0, 0.16, -0.26);
      this.headGroup.add(crown, brim, capBtn, strapArc);
    } else if (cfg.hatType === 'beanie') {
      const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.305, 14, 10), hatMat);
      beanie.position.set(0, 0.14, 0.04);
      beanie.scale.set(1.0, 0.92, 1.08);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.058, 8, 16), accentMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = 0.08;
      this.headGroup.add(beanie, cuff);
    } else if (cfg.hatType === 'hightop') {
      const hairTop = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.24, 0.28, 12), hatMat);
      hairTop.position.y = 0.25;
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.028, 6, 16, Math.PI), accentMat);
      band.position.y = 0.05;
      const cupGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.08, 12);
      cupGeo.rotateZ(Math.PI / 2);
      const cupL = new THREE.Mesh(cupGeo, accentMat);
      cupL.position.set(-0.295, 0.01, 0);
      const cupR = cupL.clone();
      cupR.position.x = 0.295;
      this.headGroup.add(hairTop, band, cupL, cupR);
    } else if (cfg.hatType === 'crown') {
      const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.23, 0.2, 8), hatMat);
      crownBase.position.y = 0.28;
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.075),
        applyCurvedWorld(
          new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.6, metalness: 0.4, roughness: 0.15 })
        )
      );
      gem.position.set(0, 0.3, -0.22);
      this.headGroup.add(crownBase, gem);
    }

    // --- 2-Jointed Articulated Arms (Shoulder + Elbow + White Cuff + Hand) ---
    const upperArmGeo = new THREE.CapsuleGeometry(0.088, 0.2, 8, 10);
    const foreArmGeo = new THREE.CapsuleGeometry(0.082, 0.18, 8, 10);
    const cuffGeo = new THREE.CylinderGeometry(0.088, 0.082, 0.055, 10);
    const handGeo = new THREE.SphereGeometry(0.082, 10, 8);

    const buildArm = (sx) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(sx, 0.6, 0);
      const up = new THREE.Mesh(upperArmGeo, hoodieMat);
      up.position.y = -0.14;
      up.castShadow = true;
      shoulder.add(up);

      const elbow = new THREE.Group();
      elbow.position.y = -0.28;
      const fore = new THREE.Mesh(foreArmGeo, hoodieMat);
      fore.position.y = -0.12;
      fore.castShadow = true;
      const cuff = new THREE.Mesh(cuffGeo, trimWhiteMat);
      cuff.position.y = -0.23;
      const hand = new THREE.Mesh(handGeo, skinMat);
      hand.position.y = -0.3;
      elbow.add(fore, cuff, hand);
      shoulder.add(elbow);

      return { shoulder, elbow };
    };

    const armL = buildArm(-0.36);
    const armR = buildArm(0.36);
    this.leftArm = armL.shoulder;
    this.leftElbow = armL.elbow;
    this.rightArm = armR.shoulder;
    this.rightElbow = armR.elbow;
    this.rig.add(this.leftArm, this.rightArm);

    // --- 2-Jointed Articulated Jeans Legs + Chunky Yellow & White High-Top Sneakers (photo-3.jpg!) ---
    const thighGeo = new THREE.CapsuleGeometry(0.115, 0.24, 8, 12);
    const shinGeo = new THREE.CapsuleGeometry(0.105, 0.22, 8, 12);
    const jeanCuffGeo = new THREE.CylinderGeometry(0.118, 0.118, 0.07, 10);
    const shoeUpperGeo = new THREE.CapsuleGeometry(0.122, 0.2, 8, 12);
    shoeUpperGeo.rotateX(Math.PI / 2);
    const shoeTongueGeo = new THREE.BoxGeometry(0.18, 0.18, 0.12);
    const shoeSoleGeo = new THREE.BoxGeometry(0.26, 0.095, 0.48);

    const superMat = applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x10b981,
        emissiveIntensity: 0.9,
        metalness: 0.35,
        roughness: 0.22,
      })
    );
    const superGeo = new THREE.CapsuleGeometry(0.155, 0.28, 6, 10);
    superGeo.rotateX(Math.PI / 2);

    const buildLeg = (sx) => {
      const hip = new THREE.Group();
      hip.position.set(sx, -0.02, 0);
      const thigh = new THREE.Mesh(thighGeo, pantsMat);
      thigh.position.y = -0.18;
      thigh.castShadow = true;
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.y = -0.36;
      const shin = new THREE.Mesh(shinGeo, pantsMat);
      shin.position.y = -0.17;
      shin.castShadow = true;
      const jeanCuff = new THREE.Mesh(jeanCuffGeo, pantsMat);
      jeanCuff.position.y = -0.33;

      // Chunky Golden-Yellow & White High-Top Sneaker (photo-3.jpg!)
      const shoeUpper = new THREE.Mesh(shoeUpperGeo, shoeMat);
      shoeUpper.position.set(0, -0.43, -0.08);
      shoeUpper.scale.set(1.05, 0.88, 1.04);
      shoeUpper.castShadow = true;

      const shoeTongue = new THREE.Mesh(shoeTongueGeo, shoeMat);
      shoeTongue.position.set(0, -0.35, -0.02);

      const shoePatch = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.09, 0.22), soleMat);
      shoePatch.position.set(0, -0.43, -0.08);

      const shoeSole = new THREE.Mesh(shoeSoleGeo, soleMat);
      shoeSole.position.set(0, -0.5, -0.08);
      shoeSole.castShadow = true;

      const superGlow = new THREE.Mesh(superGeo, superMat);
      superGlow.position.set(0, -0.47, -0.09);
      superGlow.scale.set(1.08, 0.88, 1.15);
      superGlow.visible = false;
      this._superShoeGlows.push(superGlow);

      knee.add(shin, jeanCuff, shoeUpper, shoeTongue, shoePatch, shoeSole, superGlow);
      hip.add(knee);
      return { hip, knee };
    };

    const legL = buildLeg(-0.155);
    const legR = buildLeg(0.155);
    this.leftLeg = legL.hip;
    this.leftKnee = legL.knee;
    this.rightLeg = legR.hip;
    this.rightKnee = legR.knee;
    this.rig.add(this.leftLeg, this.rightLeg);
  }

  _buildPowerupRigs(boardId) {
    // 1. Twin-Thruster Paint Jetpack Rig
    this.jetpackRig = new THREE.Group();
    this.jetpackRig.position.set(0, this.useGLB ? 1.3 : 0.42, 0.38);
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
    this.magnetRig.position.set(0, this.useGLB ? 2.25 : 1.56, 0);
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
      isCrashed = false,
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

    // Grounded soft radial blob shadow tracking ground or train roof height directly below player
    const heightAboveGround = Math.max(0, playerY - groundY);
    this.shadowDisc.position.y = -heightAboveGround + 0.04;
    const sScale = Math.max(0.3, 1 - heightAboveGround * 0.08);
    this.shadowDisc.scale.set(sScale, sScale, 1);
    if (this.shadowMat) {
      this.shadowMat.opacity = Math.max(0.18, 0.88 - heightAboveGround * 0.1);
    }

    this.jetpackRig.visible = isJetpack;
    this.boardRig.visible = hasHoverboard && !isJetpack;
    for (const sg of this._superShoeGlows) sg.visible = hasSneakers;
    this.magnetRig.visible = hasMagnet;
    if (hasMagnet) {
      this.magnetRig.rotation.y += dt * 4.2;
      this.magnetRig.position.y = (this.useGLB ? 2.25 : 1.56) + Math.sin(this.animTime * 8) * 0.09;
    }

    const targetBank = THREE.MathUtils.clamp(-laneVelocity * 0.04, -0.34, 0.34);
    this.bodyRoot.rotation.z = THREE.MathUtils.lerp(this.bodyRoot.rotation.z, targetBank, Math.min(1, dt * 14));

    let stumbleZ = 0;
    const isStumbling = this.stumbleTimer > 0;
    if (isStumbling) {
      this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
      stumbleZ = Math.sin(this.stumbleTimer * 35) * 0.24;
    }

    // Rigged GLB Character Animation Branch (Run / Jump / Roll / Stumble / Idle cross-fades)
    if (this.useGLB && this.animator) {
      if (isCrashed) {
        this.rig.position.set(0, -0.05, 0);
        this.rig.scale.set(1, 1, 1);
        this.rig.rotation.set(-0.24, 0, Math.sin(this.animTime * 18) * 0.05);
        this.animator.play('stumble', 0.08, 0.75);
        this.animator.update(dt);
        return;
      }

      if (!isPlaying) {
        this.rig.position.set(0, 0, 0);
        this.rig.scale.set(1, 1, 1);
        this.rig.rotation.set(0, Math.PI + Math.sin(this.animTime * 1.4) * 0.22, 0);
        this.animator.play('idle', 0.2, 1.0);
        this.animator.update(dt);
        return;
      }

      const targetYaw = hasHoverboard && !isJetpack ? 0.65 : 0;
      this.rig.rotation.y = THREE.MathUtils.lerp(this.rig.rotation.y, targetYaw, Math.min(1, dt * 12));

      if (isJetpack) {
        this.rig.position.y = 0.1 + Math.sin(this.animTime * 14) * 0.12;
        this.rig.rotation.x = -0.42;
        this.rig.rotation.z = stumbleZ;
        this.rig.scale.set(1, 1, 1);
        this.animator.play('idle', 0.16, 0.85);
        this.animator.update(dt);
        for (const fl of this.jetFlames) {
          fl.scale.set(0.9 + Math.random() * 0.22, 0.72 + Math.random() * 0.65, 0.9 + Math.random() * 0.22);
        }
        return;
      }

      if (isRolling) {
        this.rig.position.y = 0.04;
        this.rig.scale.set(1.04, 0.56, 1.04);
        this.animator.play('roll', 0.08, 1.4);
        this.animator.update(dt);
        return;
      }

      this.rig.scale.set(1, 1, 1);

      if (hasHoverboard) {
        const bob = Math.sin(this.animTime * 10) * 0.07;
        this.rig.position.y = 0.26 + bob;
        this.boardRig.position.y = 0.22 + bob;
        this.boardRig.rotation.z = targetBank * 0.65;
        this.rig.rotation.x = isGrounded ? 0.06 : -0.14;
        this.rig.rotation.z = stumbleZ;
        this.animator.play(isStumbling ? 'stumble' : 'idle', 0.14, 1.0);
        this.animator.update(dt);
        return;
      }

      if (isStumbling) {
        this.rig.position.y = 0;
        this.rig.rotation.x = 0.1;
        this.rig.rotation.z = stumbleZ;
        this.animator.play('stumble', 0.08, 1.35);
        this.animator.update(dt);
        return;
      }

      if (!isGrounded) {
        this.rig.position.y = 0.05;
        this.rig.rotation.x = -0.12;
        this.rig.rotation.z = 0;
        this.animator.play('jump', 0.1, 1.15);
      } else {
        this.rig.position.y = 0;
        this.rig.rotation.x = 0.12;
        this.rig.rotation.z = 0;
        this.animator.play('run', 0.12, THREE.MathUtils.clamp(speed / 16.5, 1.15, 2.55));
      }
      this.animator.update(dt);
      return;
    }

    // --- Pixar Sculpted Multi-Jointed Biomechanical Animation ---
    if (isCrashed) {
      // Dramatic backward recoil pose facing the impact so Jake never clips into barriers or snaps to Menu idle
      const wobble = Math.sin(this.animTime * 18) * 0.05;
      this.rig.rotation.set(-0.34, 0, wobble);
      this.rig.position.y = 0.78;
      this.rig.scale.set(1, 1, 1);
      this.leftArm.rotation.set(-1.35, 0, 0.52);
      this.leftElbow.rotation.x = -0.55;
      this.rightArm.rotation.set(-1.22, 0, -0.52);
      this.rightElbow.rotation.x = -0.55;
      this.leftLeg.rotation.set(-0.48, 0, 0);
      this.leftKnee.rotation.x = 0.82;
      this.rightLeg.rotation.set(0.26, 0, 0);
      this.rightKnee.rotation.x = 0.5;
      if (this.headGroup) this.headGroup.rotation.set(-0.22, 0, 0.08 + wobble);
      return;
    }

    if (!isPlaying) {
      const t = this.animTime * 3.8;
      this.rig.rotation.set(0, Math.PI + Math.sin(t * 0.45) * 0.22, 0);
      this.rig.position.y = 0.9 + Math.abs(Math.sin(t)) * 0.05;
      this.rig.scale.set(1, 1, 1);
      this.leftArm.rotation.set(Math.sin(t) * 0.18, 0, 0.12);
      this.leftElbow.rotation.x = -0.35;
      this.rightArm.rotation.set(-Math.sin(t) * 0.18, 0, -0.12);
      this.rightElbow.rotation.x = -0.35;
      this.leftLeg.rotation.set(0, 0, 0);
      this.leftKnee.rotation.x = 0;
      this.rightLeg.rotation.set(0, 0, 0);
      this.rightKnee.rotation.x = 0;
      if (this.headGroup) this.headGroup.rotation.set(Math.sin(t * 0.5) * 0.05, Math.sin(t * 0.35) * 0.12, 0);
      return;
    }

    const targetYaw = hasHoverboard && !isJetpack ? 0.58 : 0;
    this.rig.rotation.y = THREE.MathUtils.lerp(this.rig.rotation.y, targetYaw, Math.min(1, dt * 12));

    if (isJetpack) {
      this.rig.position.y = 1.0 + Math.sin(this.animTime * 14) * 0.12;
      this.rig.rotation.x = -0.45;
      this.rig.rotation.z = stumbleZ;
      this.rig.scale.set(1, 1, 1);
      this.leftArm.rotation.set(-2.3, 0, 0.16);
      this.leftElbow.rotation.x = -0.2;
      this.rightArm.rotation.set(-2.3, 0, -0.16);
      this.rightElbow.rotation.x = -0.2;
      this.leftLeg.rotation.set(0.28, 0, 0);
      this.leftKnee.rotation.x = 0.35;
      this.rightLeg.rotation.set(0.48, 0, 0);
      this.rightKnee.rotation.x = 0.45;
      for (const fl of this.jetFlames) {
        fl.scale.set(0.9 + Math.random() * 0.22, 0.72 + Math.random() * 0.65, 0.9 + Math.random() * 0.22);
      }
      return;
    }

    if (isRolling) {
      this.rig.position.y = 0.48;
      this.rig.scale.set(1.04, 0.56, 1.04);
      this.rollVisualAngle -= dt * 16;
      this.rig.rotation.x = this.rollVisualAngle;
      this.rig.rotation.z = 0;
      this.leftArm.rotation.set(-0.7, 0, 0);
      this.rightArm.rotation.set(-0.7, 0, 0);
      this.leftKnee.rotation.x = 1.1;
      this.rightKnee.rotation.x = 1.1;
      return;
    }

    this.rig.scale.set(1, 1, 1);
    this.rollVisualAngle = 0;

    if (hasHoverboard) {
      const bob = Math.sin(this.animTime * 10) * 0.08;
      this.rig.position.y = 1.1 + bob;
      this.boardRig.position.y = 0.22 + bob;
      this.boardRig.rotation.z = targetBank * 0.6;
      this.rig.rotation.x = isGrounded ? 0.08 : -0.15;
      this.rig.rotation.z = stumbleZ;
      this.leftArm.rotation.set(-0.28, 0, -0.62);
      this.leftElbow.rotation.x = -0.3;
      this.rightArm.rotation.set(0.28, 0, 0.62);
      this.rightElbow.rotation.x = -0.3;
      this.leftLeg.rotation.set(-0.22, 0, 0);
      this.leftKnee.rotation.x = 0.28;
      this.rightLeg.rotation.set(0.22, 0, 0);
      this.rightKnee.rotation.x = 0.22;
      return;
    }

    if (!isGrounded) {
      this.rig.position.y = 0.95;
      this.rig.rotation.x = -0.14;
      this.rig.rotation.z = stumbleZ;
      this.leftArm.rotation.set(-1.35, 0, 0.16);
      this.leftElbow.rotation.x = -0.5;
      this.rightArm.rotation.set(0.7, 0, -0.16);
      this.rightElbow.rotation.x = -0.7;
      this.leftLeg.rotation.set(-0.82, 0, 0);
      this.leftKnee.rotation.x = 1.05;
      this.rightLeg.rotation.set(0.45, 0, 0);
      this.rightKnee.rotation.x = 0.55;
    } else {
      // Lively 2-jointed Subway Surfers sprint cycle with knee & elbow flexion!
      this.runPhase += dt * (speed * 0.58);
      const s = Math.sin(this.runPhase);
      const c = Math.cos(this.runPhase);
      this.rig.position.y = 0.9 + Math.abs(c) * 0.13;
      this.rig.rotation.x = 0.18;
      this.rig.rotation.z = stumbleZ + s * 0.045;
      this.leftLeg.rotation.set(s * 0.95, 0, 0);
      this.leftKnee.rotation.x = Math.max(0.08, -c * 0.92 + 0.32);
      this.rightLeg.rotation.set(-s * 0.95, 0, 0);
      this.rightKnee.rotation.x = Math.max(0.08, c * 0.92 + 0.32);
      this.leftArm.rotation.set(-s * 0.85, 0, 0.1);
      this.leftElbow.rotation.x = -1.05 - s * 0.28;
      this.rightArm.rotation.set(s * 0.85, 0, -0.1);
      this.rightElbow.rotation.x = -1.05 + s * 0.28;
      if (this.headGroup) this.headGroup.rotation.set(-0.08, -s * 0.06, 0);
    }
  }
}

// =============================================================================
// 2. CHASER ENTITY (Pixar Mustache Inspector Guard + Smiling Bulldog — photo-4.jpg!)
// =============================================================================
export class ChaserEntity {
  constructor(models = null, textures = null) {
    this.models = models;
    this.textures = textures;
    this.group = new THREE.Group();
    this.phase = 0;
    this.animTime = 0;
    this.distanceBehind = 4.2;

    this.guardAnimator = null;
    this.dogAnimator = null;

    const shadowMat = applyCurvedWorld(
      new THREE.MeshBasicMaterial({
        map: this.textures?.shadowBlob || getSoftShadowTexture(),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );

    this.guardShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), shadowMat);
    this.guardShadow.rotation.x = -Math.PI / 2;
    this.guardShadow.position.set(-1.42, 0.035, 0.15);
    this.group.add(this.guardShadow);

    // --- Inspector Guard (Rigged GLB if provided, else sculpted Pixar Mustache Inspector) ---
    this.guard = new THREE.Group();
    this.guard.position.set(-1.42, 0, 0.15);
    const guardGltf = this.models?.guard || null;
    const preparedGuard = guardGltf
      ? prepareRiggedGLB(guardGltf, { targetHeight: 2.08, yawOffset: Math.PI, castShadow: true, receiveShadow: true })
      : null;

    const badgeMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xf5bf24, metalness: 0.88, roughness: 0.18 }));
    const darkMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x161d28, roughness: 0.5, metalness: 0.25 }));

    if (preparedGuard) {
      this.guard.add(preparedGuard.holder);
      this.guardAnimator = createRiggedAnimator(preparedGuard.root, preparedGuard.animations);
      this.guardAnimator.play('idle', 0.01);
    } else {
      const uniformMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x263959, roughness: 0.68, metalness: 0.06 }));
      const shirtMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x7db3e8, roughness: 0.62 }));
      const noseMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xe89c78, roughness: 0.58 }));
      const leatherMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x5c3620, roughness: 0.62 }));
      const mustacheMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x3b2112, roughness: 0.82 }));
      const silverMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xdbe4ee, metalness: 0.88, roughness: 0.2 }));

      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.44, 10, 16), uniformMat);
      torso.scale.set(1.2, 1.0, 0.9);
      torso.position.y = 1.44;
      torso.castShadow = true;

      const collarShirt = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.14), shirtMat);
      collarShirt.position.set(0, 1.78, -0.32);
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.34, 0.06), darkMat);
      tie.position.set(0, 1.62, -0.38);

      for (const by of [1.56, 1.42, 1.28]) {
        const btn = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), badgeMat);
        btn.position.set(0, by, -0.38);
        this.guard.add(btn);
      }
      const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.04, 6), badgeMat);
      badge.rotation.x = Math.PI / 2;
      badge.position.set(0.24, 1.68, -0.36);

      const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.13, 16), leatherMat);
      belt.scale.set(1.12, 1, 0.88);
      belt.position.y = 1.04;
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.08), badgeMat);
      buckle.position.set(0, 1.04, -0.4);
      for (const px of [-0.36, 0.36]) {
        const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.11), leatherMat);
        pouch.position.set(px, 1.02, -0.3);
        this.guard.add(pouch);
      }
      const radio = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, 0.09), darkMat);
      radio.position.set(-0.46, 1.08, -0.05);
      const radioAnt = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6), darkMat);
      radioAnt.position.set(-0.46, 1.26, -0.05);

      const guardHeadMat = applyCurvedWorld(
        new THREE.MeshStandardMaterial({
          map: this.textures?.guardFace || null,
          color: this.textures?.guardFace ? 0xffffff : 0xf2be92,
          roughness: 0.6,
        })
      );
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.31, 18, 14), guardHeadMat);
      head.rotation.y = Math.PI / 2;
      head.scale.set(1.02, 1.04, 0.98);
      head.position.y = 2.16;
      head.castShadow = true;

      const gNose = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), noseMat);
      gNose.scale.set(1.15, 0.85, 0.95);
      gNose.position.set(0, 2.13, -0.3);

      const mustL = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.13, 6, 8), mustacheMat);
      mustL.position.set(-0.085, 2.04, -0.29);
      mustL.rotation.set(0, 0.18, 1.32);
      const mustR = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.13, 6, 8), mustacheMat);
      mustR.position.set(0.085, 2.04, -0.29);
      mustR.rotation.set(0, -0.18, -1.32);

      const capCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.29, 0.2, 16), uniformMat);
      capCrown.position.y = 2.46;
      const capBand = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.08, 16), darkMat);
      capBand.position.y = 2.36;
      const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.045, 0.28), darkMat);
      capBrim.position.set(0, 2.33, -0.3);
      capBrim.rotation.x = 0.16;
      const capEmblem = new THREE.Mesh(new THREE.OctahedronGeometry(0.065), badgeMat);
      capEmblem.position.set(0, 2.46, -0.31);

      const gLegGeo = new THREE.CapsuleGeometry(0.155, 0.54, 8, 12);
      const bootGeo = new THREE.BoxGeometry(0.28, 0.22, 0.46);
      const buildGuardLeg = (sx) => {
        const grp = new THREE.Group();
        grp.position.set(sx, 0.96, 0);
        const legM = new THREE.Mesh(gLegGeo, uniformMat);
        legM.position.y = -0.39;
        legM.castShadow = true;
        const boot = new THREE.Mesh(bootGeo, darkMat);
        boot.position.set(0, -0.82, -0.06);
        grp.add(legM, boot);
        return grp;
      };
      this.gLeftLeg = buildGuardLeg(-0.23);
      this.gRightLeg = buildGuardLeg(0.23);

      const gArmGeo = new THREE.CapsuleGeometry(0.125, 0.44, 8, 10);
      const gHandGeo = new THREE.SphereGeometry(0.105, 8, 8);
      const buildGuardArm = (sx) => {
        const grp = new THREE.Group();
        grp.position.set(sx, 1.74, 0);
        const armM = new THREE.Mesh(gArmGeo, uniformMat);
        armM.position.y = -0.28;
        armM.castShadow = true;
        const glove = new THREE.Mesh(gHandGeo, darkMat);
        glove.position.y = -0.58;
        grp.add(armM, glove);
        return grp;
      };
      this.gLeftArm = buildGuardArm(-0.58);
      this.gRightArm = buildGuardArm(0.58);

      const torchBody = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.46, 10), silverMat);
      torchBody.rotation.x = Math.PI / 2;
      torchBody.position.set(0, -0.58, -0.22);
      const torchLens = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.06, 0.06, 10),
        applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xfff8c4 }))
      );
      torchLens.rotation.x = Math.PI / 2;
      torchLens.position.set(0, -0.58, -0.47);
      this.gRightArm.add(torchBody, torchLens);

      this.guard.add(
        torso, collarShirt, tie, badge, belt, buckle, radio, radioAnt,
        head, gNose, mustL, mustR, capCrown, capBand, capBrim, capEmblem,
        this.gLeftLeg, this.gRightLeg, this.gLeftArm, this.gRightArm
      );
    }
    this.group.add(this.guard);

    // --- Bulldog (Rigged GLB if provided, else sculpted Pixar Bulldog) ---
    this.dog = new THREE.Group();
    this.dog.position.set(1.42, 0, -0.2);

    this.dogShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.4), shadowMat);
    this.dogShadow.rotation.x = -Math.PI / 2;
    this.dogShadow.position.set(1.42, 0.035, -0.2);
    this.group.add(this.dogShadow);

    const dogGltf = this.models?.bulldog || null;
    const preparedDog = dogGltf
      ? prepareRiggedGLB(dogGltf, { targetHeight: 0.92, yawOffset: Math.PI, castShadow: true, receiveShadow: true })
      : null;

    if (preparedDog) {
      this.dog.add(preparedDog.holder);
      this.dogAnimator = createRiggedAnimator(preparedDog.root, preparedDog.animations);
      this.dogAnimator.play('idle', 0.01);
    } else {
      const dogTan = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xc27b3a, roughness: 0.78 }));
      const dogCream = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xf5e9d6, roughness: 0.8 }));
      const dogEarMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x8f5022, roughness: 0.82 }));
      const collarMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.48 }));
      const tongueMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xf47290, roughness: 0.4 }));
      const whiteEyeMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0xffffff }));
      const pupilMat = applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0x1a120b }));

      const dogBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.44, 10, 14), dogTan);
      dogBody.rotation.x = Math.PI / 2;
      dogBody.scale.set(1.12, 1.0, 0.96);
      dogBody.position.y = 0.52;
      dogBody.castShadow = true;

      const dogChest = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), dogCream);
      dogChest.position.set(0, 0.48, -0.26);

      const dogCollar = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.052, 8, 16), collarMat);
      dogCollar.position.set(0, 0.62, -0.34);
      dogCollar.rotation.x = 0.35;
      const dogTag = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 12), badgeMat);
      dogTag.rotation.x = Math.PI / 2;
      dogTag.position.set(0, 0.46, -0.54);

      const dogHead = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 12), dogTan);
      dogHead.scale.set(1.12, 0.96, 0.96);
      dogHead.position.set(0, 0.78, -0.45);
      dogHead.castShadow = true;

      const dogBlaze = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), dogCream);
      dogBlaze.scale.set(0.65, 1.25, 0.6);
      dogBlaze.position.set(0, 0.85, -0.64);

      const dogMuzzle = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), dogCream);
      dogMuzzle.scale.set(1.25, 0.78, 0.82);
      dogMuzzle.position.set(0, 0.69, -0.63);

      const dogNose = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), darkMat);
      dogNose.scale.set(1.25, 0.85, 0.9);
      dogNose.position.set(0, 0.75, -0.76);

      const dogMouth = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), applyCurvedWorld(new THREE.MeshBasicMaterial({ color: 0x4a1212 })));
      dogMouth.scale.set(1.1, 0.65, 0.6);
      dogMouth.position.set(0, 0.62, -0.7);
      const dogTongue = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.08, 6, 8), tongueMat);
      dogTongue.rotation.x = 0.55;
      dogTongue.position.set(0, 0.57, -0.76);

      for (const sx of [-0.11, 0.11]) {
        const ew = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), whiteEyeMat);
        ew.position.set(sx, 0.84, -0.66);
        const ep = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 6), pupilMat);
        ep.position.set(sx, 0.84, -0.705);
        this.dog.add(ew, ep);
      }

      const earGeo = new THREE.CapsuleGeometry(0.065, 0.12, 6, 8);
      const dogEarL = new THREE.Mesh(earGeo, dogEarMat);
      dogEarL.position.set(-0.24, 0.88, -0.42);
      dogEarL.rotation.set(0.15, 0, 0.55);
      const dogEarR = new THREE.Mesh(earGeo, dogEarMat);
      dogEarR.position.set(0.24, 0.88, -0.42);
      dogEarR.rotation.set(0.15, 0, -0.55);

      this.dogTail = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.18, 6, 8), dogCream);
      this.dogTail.position.set(0, 0.68, 0.44);
      this.dogTail.rotation.x = 0.65;

      const dLegGeo = new THREE.CapsuleGeometry(0.08, 0.2, 6, 8);
      const dPawGeo = new THREE.SphereGeometry(0.088, 8, 6);
      const makeDogLeg = (lx, lz) => {
        const g = new THREE.Group();
        g.position.set(lx, 0.36, lz);
        const m = new THREE.Mesh(dLegGeo, dogTan);
        m.position.y = -0.14;
        const paw = new THREE.Mesh(dPawGeo, dogCream);
        paw.scale.set(1, 0.72, 1.2);
        paw.position.set(0, -0.28, -0.03);
        g.add(m, paw);
        return g;
      };
      this.dogFL = makeDogLeg(-0.19, -0.24);
      this.dogFR = makeDogLeg(0.19, -0.24);
      this.dogBL = makeDogLeg(-0.19, 0.24);
      this.dogBR = makeDogLeg(0.19, 0.24);

      this.dog.add(
        dogBody, dogChest, dogCollar, dogTag, dogHead, dogBlaze, dogMuzzle,
        dogNose, dogMouth, dogTongue, dogEarL, dogEarR, this.dogTail,
        this.dogFL, this.dogFR, this.dogBL, this.dogBR
      );
    }
    this.group.add(this.dog);
  }

  update(dt, playerX, playerY, targetDist, speed, isPlaying) {
    this.animTime += dt;
    this.distanceBehind = THREE.MathUtils.lerp(this.distanceBehind, targetDist, Math.min(1, dt * 4.5));
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, playerX, Math.min(1, dt * 6));
    this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, Math.min(playerY, 0.05), Math.min(1, dt * 8));
    this.group.position.z = this.distanceBehind;

    // Smart lane-aware lateral flanking: Guard & Bulldog stay to the sides and NEVER cover Jake from camera view
    let guardLocalX = -1.45;
    let dogLocalX = 1.45;
    if (playerX < -1.8) {
      // Jake is in left lane -> both chasers flank cleanly to his right (away from left retaining wall)
      guardLocalX = 1.6;
      dogLocalX = 2.85;
    } else if (playerX > 1.8) {
      // Jake is in right lane -> both chasers flank cleanly to his left (away from right retaining wall)
      guardLocalX = -1.6;
      dogLocalX = -2.85;
    }
    const flankLerp = Math.min(1, dt * 7);
    this.guard.position.x = THREE.MathUtils.lerp(this.guard.position.x, guardLocalX, flankLerp);
    this.guardShadow.position.x = this.guard.position.x;
    this.dog.position.x = THREE.MathUtils.lerp(this.dog.position.x, dogLocalX, flankLerp);
    this.dogShadow.position.x = this.dog.position.x;

    this.group.visible = this.distanceBehind < 12.5;
    if (!this.group.visible) return;

    const runRate = THREE.MathUtils.clamp(speed / 17.5, 1.1, 2.3);

    if (this.guardAnimator) {
      this.guardAnimator.play(isPlaying ? 'run' : 'idle', 0.14, isPlaying ? runRate : 1.0);
      this.guardAnimator.update(dt);
    } else if (!isPlaying) {
      this.guard.position.y = Math.abs(Math.sin(this.animTime * 2.5)) * 0.04;
      this.gLeftLeg.rotation.x = 0;
      this.gRightLeg.rotation.x = 0;
      this.gLeftArm.rotation.x = 0;
      this.gRightArm.rotation.x = -0.45;
    } else {
      this.phase += dt * (speed * 0.56);
      const s = Math.sin(this.phase);
      this.guard.position.y = Math.abs(Math.cos(this.phase)) * 0.14;
      this.gLeftLeg.rotation.x = s * 0.88;
      this.gRightLeg.rotation.x = -s * 0.88;
      this.gLeftArm.rotation.x = -s * 0.78;
      this.gRightArm.rotation.x = s * 0.65 - 0.5;
    }

    if (this.dogAnimator) {
      this.dogAnimator.play(isPlaying ? 'run' : 'idle', 0.14, isPlaying ? runRate * 1.2 : 1.0);
      this.dogAnimator.update(dt);
    } else if (!isPlaying) {
      this.dog.position.y = Math.abs(Math.sin(this.animTime * 7)) * 0.06;
      this.dog.rotation.x = 0;
      this.dogTail.rotation.z = Math.sin(this.animTime * 16) * 0.45;
      this.dogFL.rotation.x = 0;
      this.dogFR.rotation.x = 0;
      this.dogBL.rotation.x = 0;
      this.dogBR.rotation.x = 0;
    } else {
      if (this.guardAnimator) this.phase += dt * (speed * 0.56);
      const dp = this.phase * 1.45;
      const ds = Math.sin(dp);
      this.dog.position.y = Math.abs(ds) * 0.22;
      this.dog.rotation.x = Math.cos(dp) * 0.14;
      this.dogFL.rotation.x = ds * 0.85;
      this.dogFR.rotation.x = ds * 0.75 + 0.15;
      this.dogBL.rotation.x = -ds * 0.85;
      this.dogBR.rotation.x = -ds * 0.75 - 0.15;
      this.dogTail.rotation.z = Math.sin(dp * 1.8) * 0.48;
    }
  }
}

// =============================================================================
// 3. SHARED OBSTACLE & COLLECTIBLE ASSET CACHE (Curved-World + Studio Art!)
// =============================================================================
const _textureAssetCache = new WeakMap();
let _commonAssets = null;

function getCommonAssets() {
  if (_commonAssets) return _commonAssets;

  const coinGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.11, 20);
  coinGeo.rotateX(Math.PI / 2);

  const coinRimMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      color: 0xffd028,
      emissive: 0xc87d08,
      emissiveIntensity: 0.32,
      metalness: 0.9,
      roughness: 0.2,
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
    coinRimMat,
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

  // Gold Coins: exact metalness 0.90, roughness 0.20 + subtle warm emissive glow
  const coinFaceMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.coinFace || null,
      color: 0xffdf55,
      emissive: 0xc87d08,
      emissiveIntensity: 0.32,
      metalness: 0.9,
      roughness: 0.2,
    })
  );

  // Metro Trains: exact metalness 0.35, roughness 0.40
  const sideMats = textures.trainSides.map((tex) =>
    applyCurvedWorld(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.4,
        metalness: 0.35,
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
        roughness: 0.4,
        metalness: 0.35,
        emissive: new THREE.Color(0xfff4c2),
        emissiveMap: textures.trainFrontEmissive || null,
        emissiveIntensity: 0.32,
      })
    )
  );

  const roofMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({
      map: textures.trainRoof,
      normalMap: textures.trainRoofNormal || null,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.4,
      metalness: 0.35,
    })
  );

  const trainContactAOGeo = new THREE.PlaneGeometry(W + 1.0, L + 1.25, 1, 8);
  const trainContactAOMat = applyCurvedWorld(
    new THREE.MeshBasicMaterial({
      map: textures.trainContactAO || null,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );

  const barrierContactAOGeo = new THREE.PlaneGeometry(3.2, 1.45, 1, 2);
  const barrierContactAOMat = applyCurvedWorld(
    new THREE.MeshBasicMaterial({
      map: textures.barrierContactAO || textures.shadowBlob || null,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );

  const bottomMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.3 }));
  const bogieMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x26303d, roughness: 0.62, metalness: 0.65 }));
  const wheelMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x9aa8b8, roughness: 0.25, metalness: 0.85 }));
  const steelTrimMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xc2d0de, roughness: 0.32, metalness: 0.72 }));
  const rubberMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.86, metalness: 0.08 }));
  const acBodyMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x9aa9b8, roughness: 0.45, metalness: 0.38 }));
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
    posList.push(-hw, y0, z0, hw, y0, z0, hw, y1, z1);
    uvList.push(0, t0, 1, t0, 1, t1);
    posList.push(-hw, y0, z0, hw, y1, z1, -hw, y1, z1);
    uvList.push(0, t0, 1, t1, 0, t1);
    posList.push(-hw, 0, z0, -hw, y0, z0, -hw, y1, z1);
    uvList.push(t0, 0, t0, t0, t1, t1);
    posList.push(-hw, 0, z0, -hw, y1, z1, -hw, 0, z1);
    uvList.push(t0, 0, t1, t1, t1, 0);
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
      normalMap: textures.rampNormal || null,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.5,
      metalness: 0.3,
      side: THREE.DoubleSide,
    })
  );

  const rampCurbLen = Math.hypot(rLen, H - 0.06);
  const rampCurbGeo = new THREE.BoxGeometry(0.12, 0.18, rampCurbLen, 1, 1, 6);
  const rampCurbMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0xff7a18, roughness: 0.45, metalness: 0.25 }));

  const barrierPostMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x3b4754, roughness: 0.42, metalness: 0.75 }));
  const barrierFootMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ color: 0x64707d, roughness: 0.88, metalness: 0.05 }));
  const barrierRedMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ map: textures.barrierRed, roughness: 0.48, metalness: 0.16 }));
  const barrierYellowMat = applyCurvedWorld(new THREE.MeshStandardMaterial({ map: textures.barrierYellow, roughness: 0.46, metalness: 0.16 }));
  const amberLampMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({ color: 0xffb703, emissive: 0xff9f1c, emissiveIntensity: 1.25, roughness: 0.22 })
  );
  const redLampMat = applyCurvedWorld(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.2, roughness: 0.22 })
  );

  const assets = {
    coinFaceMat,
    sideMats,
    frontMats,
    roofMat,
    trainContactAOGeo,
    trainContactAOMat,
    barrierContactAOGeo,
    barrierContactAOMat,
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

  const body = new THREE.Mesh(A.bodyGeo, materials);
  body.position.y = 0.24 + A.mainBodyH * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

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

  for (const acZ of [-3.6, 3.4]) {
    const ac = new THREE.Mesh(A.acPodGeo, A.acBodyMat);
    ac.position.set(0, H + 0.06, acZ);
    const vent = new THREE.Mesh(A.acVentGeo, A.acGrilleMat);
    vent.position.set(0, H + 0.135, acZ);
    group.add(ac, vent);
  }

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

  // Grounded contact-shadow darkening AO plane where train meets the track
  const contactShadow = new THREE.Mesh(A.trainContactAOGeo, A.trainContactAOMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.03;
  contactShadow.renderOrder = 1;
  group.add(contactShadow);

  return { group, beamMat, frontMat };
}

export function createLowBarrierMesh(textures) {
  const A = getTextureAssets(textures);
  const group = new THREE.Group();

  const contactShadow = new THREE.Mesh(A.barrierContactAOGeo, A.barrierContactAOMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.028;
  contactShadow.renderOrder = 1;
  group.add(contactShadow);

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

  const contactShadow = new THREE.Mesh(A.barrierContactAOGeo, A.barrierContactAOMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.028;
  contactShadow.scale.set(1.06, 1.05, 1);
  contactShadow.renderOrder = 1;
  group.add(contactShadow);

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

export function createCoinMesh(textures = null) {
  const C = getCommonAssets();
  const faceMat = textures ? getTextureAssets(textures).coinFaceMat : C.coinRimMat;
  const mesh = new THREE.Mesh(C.coinGeo, [C.coinRimMat, faceMat, faceMat]);
  mesh.castShadow = false;
  return mesh;
}

export function createCoinInstancedMesh(textures = null, maxCount = 256) {
  const C = getCommonAssets();
  const faceMat = textures ? getTextureAssets(textures).coinFaceMat : C.coinRimMat;
  const inst = new THREE.InstancedMesh(C.coinGeo, [C.coinRimMat, faceMat, faceMat], maxCount);
  inst.castShadow = false;
  inst.receiveShadow = false;
  return inst;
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
