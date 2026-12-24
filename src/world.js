import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DAY_CYCLE, LANES } from './config.js';
import { applyCurvedWorld, updateCurvedWorld } from './curvedWorld.js';

const SEGMENT_LENGTH = 36;
const SEGMENT_COUNT = 8;
const SLEEPERS_PER_LANE = 16;

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunVisibility;
  uniform float uNightFactor;
  uniform float uTime;

  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p = p * 2.04 + vec2(13.7, 7.3);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -0.2, 1.0);

    // Horizon blends seamlessly into exact THREE.Fog horizon color
    vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
    sky = mix(sky, uTopColor, smoothstep(0.18, 0.78, h));

    // Lock low horizon cleanly to uHorizonColor so curved-world fog fades invisibly
    float lowerBlend = smoothstep(0.06, -0.02, dir.y);
    sky = mix(sky, uHorizonColor, lowerBlend);

    vec3 sDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sDir), 0.0);
    float mieWide = pow(sunDot, 5.0) * 0.3;
    float mieTight = pow(sunDot, 38.0) * 0.48;
    float sunDisk = smoothstep(0.9962, 0.9988, sunDot) * 1.85;
    sky += uSunColor * (mieWide + mieTight + sunDisk) * uSunVisibility;

    if (dir.y > 0.03) {
      vec2 cloudUV = dir.xz / (dir.y + 0.28) * 1.15 + vec2(uTime * 0.009, uTime * 0.004);
      float n = fbm(cloudUV);
      float cloudMask = smoothstep(0.5, 0.73, n) * smoothstep(0.03, 0.16, dir.y) * (1.0 - smoothstep(0.66, 0.98, dir.y) * 0.35);
      vec3 cloudLit = mix(vec3(1.0, 0.995, 0.98), uSunColor * 1.08, 0.22 + pow(sunDot, 3.0) * 0.35);
      vec3 cloudNight = vec3(0.14, 0.19, 0.36);
      vec3 cloudCol = mix(cloudLit, cloudNight, uNightFactor * 0.88);
      sky = mix(sky, cloudCol, cloudMask * mix(0.82, 0.28, uNightFactor));
    }

    if (uNightFactor > 0.3 && dir.y > 0.08) {
      vec2 starGrid = floor((dir.xz / (dir.y + 0.35)) * 95.0);
      float starRand = hash21(starGrid);
      if (starRand > 0.986) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 2.8 + starRand * 120.0);
        float starAlpha = smoothstep(0.32, 0.88, uNightFactor) * smoothstep(0.08, 0.32, dir.y) * twinkle;
        vec3 starCol = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.94, 0.82), fract(starRand * 37.0));
        sky += starCol * starAlpha * 0.9;
      }
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export class World {
  constructor(container, textures) {
    this.container = container;
    this.textures = textures;
    this.cycleTime = 0;
    this.nightFactor = 0;
    this.currentPhaseName = 'DAY';
    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this._elapsed = 0;

    this._disposableGeos = [];
    this._disposableMats = [];

    const dayPhase = DAY_CYCLE.phases[0];

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(dayPhase.skyTop);
    // Linear THREE.Fog matching exact horizon sky color for each Day/Sunset/Night phase
    this.scene.fog = new THREE.Fog(dayPhase.skyFog, dayPhase.fogNear, dayPhase.fogFar);

    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.2, 260);
    this.camera.position.set(0, 6.0, 10.2);
    this.camera.lookAt(0, 2.2, -14);
    this.baseFov = 62;

    // Renderer capped at DPR 1.5 for locked 60 FPS on iPhone Safari + calibrated ACESFilmicToneMapping
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this._envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this._envRT.texture;
    this.scene.environmentIntensity = 0.36;
    roomEnv.dispose();
    pmrem.dispose();

    // 1. Pixar-Style High-Contrast Lighting Rig (reduced ambient fill so cast shadows read crisply)
    this.hemiLight = new THREE.HemisphereLight(dayPhase.hemiSky, dayPhase.hemiGround, dayPhase.hemiIntensity);
    this.scene.add(this.hemiLight);

    // Warm sun (#fff1d0) with sharp, focused PCFShadowMap centered directly ahead of the player
    this.sunLight = new THREE.DirectionalLight(dayPhase.sunColor, dayPhase.sunIntensity);
    this.sunLight.position.set(22, 34, 8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 92;
    this.sunLight.shadow.camera.left = -14;
    this.sunLight.shadow.camera.right = 14;
    this.sunLight.shadow.camera.top = 26;
    this.sunLight.shadow.camera.bottom = -16;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.02;
    this.sunLight.target.position.set(0, 0, -14);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle sky-bounce rim light so shaded train fronts retain shape without flattening contrast
    this.rimLight = new THREE.DirectionalLight(0xc8e6ff, 0.24);
    this.rimLight.position.set(-16, 18, 22);
    this.scene.add(this.rimLight);

    this.cloudMat = null;
    this._buildSkyObjects();

    this.segments = [];
    this.lampMaterials = [];
    this.lampHaloMaterials = [];
    this.windowMaterials = [];
    this.beaconMaterials = [];
    this._buildTrackSegments();

    // Reusable scratch objects (zero per-frame allocations!)
    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
    this._sunDir = new THREE.Vector3(0.38, 0.52, -0.76).normalize();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  _trackGeo(g) {
    this._disposableGeos.push(g);
    return g;
  }

  _trackMat(m, curved = true) {
    if (curved) applyCurvedWorld(m);
    this._disposableMats.push(m);
    return m;
  }

  _buildSkyObjects() {
    this.skyGroup = new THREE.Group();
    this.scene.add(this.skyGroup);

    const domeGeo = this._trackGeo(new THREE.SphereGeometry(215, 32, 20));
    this.skyMat = this._trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: {
          uTopColor: { value: new THREE.Color(0x1e8eed) },
          uMidColor: { value: new THREE.Color(0x6ec7ff) },
          uHorizonColor: { value: new THREE.Color(0xb7e4ff) },
          uSunDir: { value: new THREE.Vector3(0.38, 0.52, -0.76).normalize() },
          uSunColor: { value: new THREE.Color(0xfff4dc) },
          uSunVisibility: { value: 1.0 },
          uNightFactor: { value: 0.0 },
          uTime: { value: 0.0 },
        },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
      false
    );
    this.skyDome = new THREE.Mesh(domeGeo, this.skyMat);
    this.skyDome.renderOrder = -2;
    this.skyGroup.add(this.skyDome);

    // Big Fluffy Pixar-Style 3D Cartoon Clouds
    this.cloudMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xdff2ff,
        emissiveIntensity: 0.28,
        roughness: 0.94,
        metalness: 0.0,
        fog: false,
      }),
      false
    );
    const puffGeo = this._trackGeo(new THREE.SphereGeometry(1, 12, 10));
    const cloudCoords = [
      [-34, 42, -110, 4.6],
      [28, 38, -125, 5.2],
      [-8, 32, -155, 3.8],
      [48, 46, -145, 4.4],
      [-52, 48, -138, 4.2],
      [8, 48, -118, 3.6],
    ];
    this.clouds = [];
    for (const [cx, cy, cz, sc] of cloudCoords) {
      const cg = new THREE.Group();
      const puffs = [
        [0, 0, 0, 1.35, 0.9, 0.95],
        [-1.25, -0.22, 0.1, 0.95, 0.68, 0.85],
        [1.3, -0.25, -0.1, 1.0, 0.7, 0.85],
        [0.45, 0.45, 0, 0.85, 0.72, 0.8],
        [-0.55, 0.32, 0.15, 0.78, 0.65, 0.78],
      ];
      for (const [px, py, pz, sx, sy, sz] of puffs) {
        const m = new THREE.Mesh(puffGeo, this.cloudMat);
        m.position.set(px * sc, py * sc, pz * sc);
        m.scale.set(sx * sc, sy * sc, sz * sc);
        cg.add(m);
      }
      cg.position.set(cx, cy, cz);
      this.skyGroup.add(cg);
      this.clouds.push({ group: cg, baseX: cx, phase: Math.random() * 6.28 });
    }

    const moonGeo = this._trackGeo(new THREE.SphereGeometry(5.2, 20, 16));
    this.moonMat = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0xeaf2ff, fog: false, transparent: true, opacity: 0 }),
      false
    );
    this.moonMesh = new THREE.Mesh(moonGeo, this.moonMat);
    this.moonMesh.position.set(-42, 54, -165);
    this.skyGroup.add(this.moonMesh);

    if (this.textures.glowSprite) {
      this.moonHaloMat = this._trackMat(
        new THREE.SpriteMaterial({
          map: this.textures.glowSprite,
          color: 0x9ec5ff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
        false
      );
      this.moonHalo = new THREE.Sprite(this.moonHaloMat);
      this.moonHalo.scale.set(34, 34, 1);
      this.moonHalo.position.copy(this.moonMesh.position);
      this.skyGroup.add(this.moonHalo);
    }

    const starCount = 220;
    const positions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = 0.14 + Math.random() * 1.15;
      const r = 188;
      positions[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
      positions[i * 3 + 1] = Math.sin(phi) * r;
      positions[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
    }
    const starGeo = this._trackGeo(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = this._trackMat(
      new THREE.PointsMaterial({ color: 0xeef5ff, size: 1.35, transparent: true, opacity: 0, fog: false, depthWrite: false }),
      false
    );
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.skyGroup.add(this.stars);
  }

  _buildTrackSegments() {
    // --- Tuned Rich PBR Materials with Procedural Normal & Roughness Maps ---
    const trackBedMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.track3Lane || this.textures.trackLane,
        color: 0xe2ceb8,
        normalMap: this.textures.trackNormal || null,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: this.textures.trackRoughness || null,
        roughness: 0.95,
        metalness: 0.0,
      })
    );

    const ballastShoulderMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.ballastShoulder,
        color: 0xd6bfa4,
        normalMap: this.textures.ballastNormal || null,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: this.textures.ballastRoughness || null,
        roughness: 0.95,
        metalness: 0.0,
      })
    );

    // Instanced 3D Wooden Track Sleepers: metalness 0, roughness 0.92 + wood grain normalMap
    const sleeperMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.sleeper || null,
        color: 0xdcc4aa,
        normalMap: this.textures.sleeperNormal || null,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: this.textures.sleeperRoughness || null,
        roughness: 0.92,
        metalness: 0.0,
      })
    );

    // Steel Rails: exact metalness 0.85, roughness 0.25
    const railHeadMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xdde7f0,
        roughness: 0.25,
        metalness: 0.85,
      })
    );
    const railBaseMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x544438,
        roughness: 0.58,
        metalness: 0.72,
      })
    );

    const sideGroundMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.asphalt,
        color: 0xd0c6ba,
        roughness: 0.93,
        metalness: 0.0,
      })
    );
    const curbMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc0b3a0,
        roughness: 0.92,
        metalness: 0.0,
      })
    );

    // Brick Retaining Walls: richer warm terracotta tone + deeper brick normal relief
    const wallMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.wall,
        color: 0xe5ccc0,
        normalMap: this.textures.wallNormal || null,
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: this.textures.wallRoughness || null,
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    const concreteCapMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc7bba8,
        roughness: 0.92,
        metalness: 0.0,
      })
    );

    // Deep grounded Contact-Shadow AO Darkening Strip along retaining wall bases
    const wallContactAOMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: this.textures.wallContactAO || null,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );

    const steelDarkMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x2a3644, roughness: 0.38, metalness: 0.72 }));
    const tunnelMat = this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.tunnel, roughness: 0.92, metalness: 0.0 }));
    const hazardStripeMat = this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.barrierYellow, roughness: 0.65, metalness: 0.08 }));

    const lampMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffc65c, emissiveIntensity: 0.35, roughness: 0.25 })
    );
    this.lampMaterials.push(lampMat);

    const tunnelStripMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf4f9ff, emissive: 0xdbeeff, emissiveIntensity: 1.45, roughness: 0.2 })
    );
    const lampHaloMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: this.textures.glowSprite,
        color: 0xffd275,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.lampHaloMaterials.push(lampHaloMat);

    const tunnelGlowMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xd8ecff,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );

    const signalGreenMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0x22e564, emissive: 0x16c754, emissiveIntensity: 1.8, roughness: 0.22 })
    );
    const signalRedMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.4, roughness: 0.22 })
    );

    // Traffic Cone Materials (Instanced across segments!)
    const coneOrangeMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xf55d12, roughness: 0.48, metalness: 0.04 }));
    const coneWhiteMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xedf2f7, roughness: 0.48, metalness: 0.04 }));

    // Stylized Pixar Multi-Cluster Foliage Trees (Textured Bark + Bottom Olive -> Mid Emerald -> Top Warm Lime)
    const barkMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.bark || null,
        normalMap: this.textures.barkNormal || null,
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: this.textures.barkRoughness || null,
        color: 0xa26c40,
        roughness: 0.94,
        metalness: 0.0,
      })
    );
    const foliageBottomMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x245222, roughness: 0.92, metalness: 0.0 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x2d6126, roughness: 0.9, metalness: 0.0 })),
    ];
    const foliageMidMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x3f8f2c, roughness: 0.86, metalness: 0.0 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x4ca332, roughness: 0.86, metalness: 0.0 })),
    ];
    const foliageTopMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x76cc37, roughness: 0.82, metalness: 0.0 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x90de46, roughness: 0.82, metalness: 0.0 })),
    ];
    const treeShadowMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: this.textures.shadowBlob || null,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      })
    );
    const ivyMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x3b8c2c, roughness: 0.88, metalness: 0.0 }));

    // User's Building Facades: richer non-clipped saturation + procedural facadeNormal & facadeRoughness
    const buildingMaterials = (this.textures.buildingVariants || []).map((v) => {
      const richColor = new THREE.Color(v.tint ?? 0xffffff).multiplyScalar(0.88);
      const mat = this._trackMat(
        new THREE.MeshStandardMaterial({
          map: v.map,
          color: richColor,
          normalMap: this.textures.facadeNormal || null,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: this.textures.facadeRoughness || null,
          roughness: 0.93,
          metalness: 0.0,
          emissive: new THREE.Color(0xfff1cc),
          emissiveMap: v.emissiveMap,
          emissiveIntensity: 0.04,
        })
      );
      this.windowMaterials.push(mat);
      return mat;
    });

    const roofParapetMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xcbbfaa, roughness: 0.92, metalness: 0.0 }));
    const hvacMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xc2cbd4, roughness: 0.58, metalness: 0.22 }));
    const woodTowerMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x8f5f36, roughness: 0.92, metalness: 0.0 }));
    const woodRoofMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x624024, roughness: 0.92, metalness: 0.0 }));
    const dishMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xd4dde6, roughness: 0.46, metalness: 0.22 }));
    const awningMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningRed, color: 0xebebeb, roughness: 0.88, metalness: 0.0 })),
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningYellow, color: 0xebebeb, roughness: 0.88, metalness: 0.0 })),
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningTeal, color: 0xebebeb, roughness: 0.88, metalness: 0.0 })),
    ];
    const laundryMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xeb4c42, roughness: 0.9, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xf2c630, roughness: 0.9, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x2ca9e6, roughness: 0.9, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xeaeef2, roughness: 0.9, side: THREE.DoubleSide })),
    ];

    // --- Shared Subdivided Geometries (Curved-World ready!) ---
    const Z_SEGS = 18;
    const trackBedGeo = this._trackGeo(new THREE.PlaneGeometry(9.6, SEGMENT_LENGTH, 3, Z_SEGS));
    const shoulderGeo = this._trackGeo(new THREE.PlaneGeometry(1.9, SEGMENT_LENGTH, 1, Z_SEGS));
    const contactAOGeo = this._trackGeo(new THREE.PlaneGeometry(1.75, SEGMENT_LENGTH, 1, Z_SEGS));
    const sidewalkGeo = this._trackGeo(new THREE.BoxGeometry(28, 0.5, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const curbGeo = this._trackGeo(new THREE.BoxGeometry(1.15, 0.42, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallGeo = this._trackGeo(new THREE.BoxGeometry(0.65, 4.1, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallCapGeo = this._trackGeo(new THREE.BoxGeometry(0.92, 0.28, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const pilasterGeo = this._trackGeo(new THREE.BoxGeometry(0.95, 4.2, 0.88));

    const sleeperGeo = this._trackGeo(new THREE.BoxGeometry(2.15, 0.075, 0.34));
    const railBaseGeo = this._trackGeo(new THREE.BoxGeometry(0.14, 0.055, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const railHeadGeo = this._trackGeo(new THREE.BoxGeometry(0.1, 0.095, SEGMENT_LENGTH, 1, 1, Z_SEGS));

    // Traffic Cone & Ivy Geometries
    const coneBaseGeo = this._trackGeo(new THREE.BoxGeometry(0.5, 0.07, 0.5));
    const coneBodyGeo = this._trackGeo(new THREE.ConeGeometry(0.2, 0.62, 10));
    const coneRingGeo = this._trackGeo(new THREE.CylinderGeometry(0.105, 0.145, 0.14, 10));
    const ivyBlobGeo = this._trackGeo(new THREE.DodecahedronGeometry(0.55, 1));
    const ivyVineGeo = this._trackGeo(new THREE.CapsuleGeometry(0.18, 0.9, 5, 8));

    // Slim Side Streetlamp
    const lampPostGeo = this._trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 5.2, 8));
    const lampArmGeo = this._trackGeo(new THREE.BoxGeometry(1.3, 0.1, 0.1));
    const lampLensGeo = this._trackGeo(new THREE.SphereGeometry(0.22, 10, 8));
    const lampHaloGeo = this._trackGeo(new THREE.PlaneGeometry(3.0, 3.0));

    // Signal & Pixar Multi-Cluster Tree Geometries
    const sigPoleGeo = this._trackGeo(new THREE.CylinderGeometry(0.1, 0.12, 4.4, 8));
    const sigBoxGeo = this._trackGeo(new THREE.BoxGeometry(0.5, 1.38, 0.38));
    const sigLensGeo = this._trackGeo(new THREE.SphereGeometry(0.14, 10, 8));

    const trunkGeo = this._trackGeo(new THREE.CylinderGeometry(0.18, 0.38, 4.75, 9));
    const rootFlareGeo = this._trackGeo(new THREE.CylinderGeometry(0.36, 0.56, 0.58, 8));
    const foliageClusterGeo = this._trackGeo(new THREE.IcosahedronGeometry(1.0, 2));
    const treeShadowGeo = this._trackGeo(new THREE.PlaneGeometry(4.6, 4.6));

    // Bridge & Tunnel Geometries
    const bridgeDeckGeo = this._trackGeo(new THREE.BoxGeometry(19.5, 1.35, 11.2, 1, 1, 6));
    const bridgePillarGeo = this._trackGeo(new THREE.BoxGeometry(1.65, 12.2, 10.6, 1, 1, 5));
    const bridgeRailGeo = this._trackGeo(new THREE.BoxGeometry(19.5, 1.1, 0.25));
    const bridgeHazardGeo = this._trackGeo(new THREE.BoxGeometry(15.2, 0.42, 0.12));

    const tunnelLen = SEGMENT_LENGTH * 0.78;
    const tunnelRoofGeo = this._trackGeo(new THREE.BoxGeometry(17.4, 1.9, tunnelLen, 1, 1, 14));
    const tunnelWallGeo = this._trackGeo(new THREE.BoxGeometry(1.4, 11.6, tunnelLen, 1, 1, 14));
    const tunnelRibWallGeo = this._trackGeo(new THREE.BoxGeometry(0.45, 10.8, 0.65));
    const tunnelRibRoofGeo = this._trackGeo(new THREE.BoxGeometry(15.6, 0.55, 0.65));
    const tunnelPortalTopGeo = this._trackGeo(new THREE.BoxGeometry(18.4, 2.4, 1.2));
    const tunnelLampFixtureGeo = this._trackGeo(new THREE.BoxGeometry(4.8, 0.18, 0.42));
    const tunnelLampGlowGeo = this._trackGeo(new THREE.PlaneGeometry(6.8, 2.8));

    // Building & Rooftop Prop Geometries
    const unitBoxGeo = this._trackGeo(new THREE.BoxGeometry(1, 1, 1, 1, 1, 6));
    const hvacUnitGeo = this._trackGeo(new THREE.BoxGeometry(2.1, 1.1, 1.8));
    const towerTankGeo = this._trackGeo(new THREE.CylinderGeometry(1.55, 1.65, 2.8, 12));
    const towerRoofGeo = this._trackGeo(new THREE.ConeGeometry(1.88, 1.25, 12));
    const towerLegGeo = this._trackGeo(new THREE.BoxGeometry(0.18, 2.2, 0.18));
    const dishBowlGeo = this._trackGeo(new THREE.SphereGeometry(0.9, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.45));
    const awningGeo = this._trackGeo(new THREE.BoxGeometry(1.35, 0.16, 4.6));
    const firePlatformGeo = this._trackGeo(new THREE.BoxGeometry(1.1, 0.1, 4.2));
    const fireRailGeo = this._trackGeo(new THREE.BoxGeometry(0.08, 0.72, 4.2));
    const fireLadderGeo = this._trackGeo(new THREE.BoxGeometry(0.1, 3.8, 0.12));
    const clotheslineGeo = this._trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 26.5, 5));
    clotheslineGeo.rotateZ(Math.PI / 2);
    const clothGeo = this._trackGeo(new THREE.PlaneGeometry(0.95, 1.35));

    // Reusable init-time matrix for populating InstancedMeshes cleanly
    const dummy = new THREE.Object3D();

    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const seg = new THREE.Group();
      seg.position.z = 18 - i * SEGMENT_LENGTH;

      // 1. Hand-Painted 3-Lane Track Bed + Warm Gravel Shoulders (single plane across all 3 lanes!)
      const trackBed = new THREE.Mesh(trackBedGeo, trackBedMat);
      trackBed.rotation.x = -Math.PI / 2;
      trackBed.receiveShadow = true;
      seg.add(trackBed);

      for (const side of [-1, 1]) {
        const shoulder = new THREE.Mesh(shoulderGeo, ballastShoulderMat);
        shoulder.rotation.x = -Math.PI / 2;
        shoulder.position.set(side * 5.75, -0.005, 0);
        shoulder.receiveShadow = true;
        seg.add(shoulder);

        // Contact-Shadow Darkening AO Strip where retaining wall / curb meets the track bed
        const contactAO = new THREE.Mesh(contactAOGeo, wallContactAOMat);
        contactAO.rotation.x = -Math.PI / 2;
        contactAO.rotation.z = side > 0 ? Math.PI : 0;
        contactAO.position.set(side * 5.65, 0.022, 0);
        seg.add(contactAO);
      }

      // 2. INSTANCED 3D WOODEN TRACK SLEEPERS (48 sleepers = 1 single draw call per segment!)
      const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, SLEEPERS_PER_LANE * LANES.length);
      sleeperInst.receiveShadow = true;
      let sIdx = 0;
      const sleeperStep = SEGMENT_LENGTH / SLEEPERS_PER_LANE;
      for (const lx of LANES) {
        for (let s = 0; s < SLEEPERS_PER_LANE; s++) {
          const sz = -SEGMENT_LENGTH * 0.5 + (s + 0.5) * sleeperStep;
          dummy.position.set(lx, 0.036, sz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          sleeperInst.setMatrixAt(sIdx++, dummy.matrix);
        }
      }
      sleeperInst.instanceMatrix.needsUpdate = true;
      seg.add(sleeperInst);

      // 3. Curbs, Brick Retaining Walls (w/ Normal+Roughness Maps) & Instanced Pilasters
      const pilasterInst = new THREE.InstancedMesh(pilasterGeo, concreteCapMat, 6);
      pilasterInst.castShadow = true;
      pilasterInst.receiveShadow = true;
      let pIdx = 0;

      const conePositions = [];

      for (const side of [-1, 1]) {
        const sidewalk = new THREE.Mesh(sidewalkGeo, sideGroundMat);
        sidewalk.position.set(side * 20.6, -0.1, 0);
        sidewalk.receiveShadow = true;
        seg.add(sidewalk);

        const curb = new THREE.Mesh(curbGeo, curbMat);
        curb.position.set(side * 6.85, 0.21, 0);
        curb.receiveShadow = true;
        seg.add(curb);

        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.set(side * 7.68, 2.05, 0);
        wall.receiveShadow = true;
        wall.castShadow = true;
        seg.add(wall);

        const wallCap = new THREE.Mesh(wallCapGeo, concreteCapMat);
        wallCap.position.set(side * 7.68, 4.18, 0);
        wallCap.receiveShadow = true;
        seg.add(wallCap);

        for (const pz of [-12, 0, 12]) {
          dummy.position.set(side * 7.62, 2.1, pz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pilasterInst.setMatrixAt(pIdx++, dummy.matrix);
        }

        if (i !== 7) {
          for (const iz of [-7, 8]) {
            const tuftBase = new THREE.Mesh(foliageClusterGeo, foliageBottomMats[i % foliageBottomMats.length]);
            tuftBase.position.set(side * 7.62, 4.42, iz);
            tuftBase.scale.set(0.52, 0.34, 0.85);
            tuftBase.receiveShadow = true;

            const tuftMid = new THREE.Mesh(foliageClusterGeo, ivyMat);
            tuftMid.position.set(side * 7.45, 4.3, iz + 0.38);
            tuftMid.scale.set(0.38, 0.28, 0.56);

            const tuftTip = new THREE.Mesh(foliageClusterGeo, foliageTopMats[i % foliageTopMats.length]);
            tuftTip.position.set(side * 7.58, 4.62, iz - 0.18);
            tuftTip.scale.set(0.36, 0.26, 0.52);
            seg.add(tuftBase, tuftMid, tuftTip);
          }

          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) {
            conePositions.push([side * 6.62, 0.42, -6], [side * 6.62, 0.42, 10]);
          }
        }
      }
      pilasterInst.instanceMatrix.needsUpdate = true;
      seg.add(pilasterInst);

      // INSTANCED TRAFFIC CONES (all cones per segment batched into InstancedMeshes!)
      if (conePositions.length > 0) {
        const n = conePositions.length;
        const cBaseInst = new THREE.InstancedMesh(coneBaseGeo, coneOrangeMat, n);
        const cBodyInst = new THREE.InstancedMesh(coneBodyGeo, coneOrangeMat, n);
        const cRingInst = new THREE.InstancedMesh(coneRingGeo, coneWhiteMat, n);
        cBodyInst.castShadow = true;
        for (let ci = 0; ci < n; ci++) {
          const [cx, cy, cz] = conePositions[ci];
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);

          dummy.position.set(cx, cy + 0.035, cz);
          dummy.updateMatrix();
          cBaseInst.setMatrixAt(ci, dummy.matrix);

          dummy.position.set(cx, cy + 0.36, cz);
          dummy.updateMatrix();
          cBodyInst.setMatrixAt(ci, dummy.matrix);

          dummy.position.set(cx, cy + 0.4, cz);
          dummy.updateMatrix();
          cRingInst.setMatrixAt(ci, dummy.matrix);
        }
        cBaseInst.instanceMatrix.needsUpdate = true;
        cBodyInst.instanceMatrix.needsUpdate = true;
        cRingInst.instanceMatrix.needsUpdate = true;
        seg.add(cBaseInst, cBodyInst, cRingInst);
      }

      // 4. Gleaming Metallic Steel Rails (metalness 0.85, roughness 0.25)
      for (const lx of LANES) {
        for (const rOff of [-0.82, 0.82]) {
          const rBase = new THREE.Mesh(railBaseGeo, railBaseMat);
          rBase.position.set(lx + rOff, 0.075, 0);
          seg.add(rBase);

          const rHead = new THREE.Mesh(railHeadGeo, railHeadMat);
          rHead.position.set(lx + rOff, 0.13, 0);
          seg.add(rHead);
        }
      }

      // 5. Side Wall Streetlamps
      if (i !== 7 && i % 2 === 1) {
        for (const side of [-1, 1]) {
          const post = new THREE.Mesh(lampPostGeo, steelDarkMat);
          post.position.set(side * 7.55, 6.7, 0);
          const arm = new THREE.Mesh(lampArmGeo, steelDarkMat);
          arm.position.set(side * 6.9, 9.2, 0);
          const lens = new THREE.Mesh(lampLensGeo, lampMat);
          lens.position.set(side * 6.3, 9.05, 0);
          seg.add(post, arm, lens);
          if (this.textures.glowSprite) {
            const halo = new THREE.Mesh(lampHaloGeo, lampHaloMat);
            halo.position.set(side * 6.3, 9.0, 0.2);
            seg.add(halo);
          }
        }
      }

      // 6. Trackside Railway Signals
      if (i % 2 === 0 && i !== 7) {
        const sigSide = i % 4 === 0 ? -1 : 1;
        const sigZ = -SEGMENT_LENGTH * 0.3;
        const sigPole = new THREE.Mesh(sigPoleGeo, steelDarkMat);
        sigPole.position.set(sigSide * 6.5, 2.2, sigZ);
        const sigBox = new THREE.Mesh(sigBoxGeo, steelDarkMat);
        sigBox.position.set(sigSide * 6.5, 4.15, sigZ);
        const rLight = new THREE.Mesh(sigLensGeo, signalRedMat);
        rLight.position.set(sigSide * 6.5, 4.46, sigZ + 0.18);
        const gLight = new THREE.Mesh(sigLensGeo, signalGreenMat);
        gLight.position.set(sigSide * 6.5, 3.84, sigZ + 0.18);
        seg.add(sigPole, sigBox, rLight, gLight);
      }

      // 7. Sunlit Overpass Bridge (Segment 3) & Tunnel (Segment 7)
      if (i === 3) {
        const bridge = new THREE.Group();
        const deck = new THREE.Mesh(bridgeDeckGeo, concreteCapMat);
        deck.position.set(0, 12.6, 0);
        deck.castShadow = true;
        deck.receiveShadow = true;
        bridge.add(deck);

        for (const gz of [-5.2, 5.2]) {
          const rail = new THREE.Mesh(bridgeRailGeo, concreteCapMat);
          rail.position.set(0, 13.75, gz);
          bridge.add(rail);
        }
        const hazard = new THREE.Mesh(bridgeHazardGeo, hazardStripeMat);
        hazard.position.set(0, 11.95, 5.64);
        bridge.add(hazard);

        for (const side of [-1, 1]) {
          const pillar = new THREE.Mesh(bridgePillarGeo, concreteCapMat);
          pillar.position.set(side * 8.45, 6.1, 0);
          pillar.castShadow = true;
          pillar.receiveShadow = true;
          bridge.add(pillar);
        }
        seg.add(bridge);
      } else if (i === 7) {
        const tunnel = new THREE.Group();
        const roof = new THREE.Mesh(tunnelRoofGeo, tunnelMat);
        roof.position.set(0, 11.45, 0);
        roof.receiveShadow = true;
        tunnel.add(roof);

        for (const side of [-1, 1]) {
          const tWall = new THREE.Mesh(tunnelWallGeo, tunnelMat);
          tWall.position.set(side * 7.95, 5.8, 0);
          tWall.receiveShadow = true;
          tunnel.add(tWall);
        }
        for (const pz of [tunnelLen * 0.5, -tunnelLen * 0.5]) {
          const fascia = new THREE.Mesh(tunnelPortalTopGeo, concreteCapMat);
          fascia.position.set(0, 11.6, pz);
          tunnel.add(fascia);
        }
        const tHazard = new THREE.Mesh(bridgeHazardGeo, hazardStripeMat);
        tHazard.position.set(0, 10.58, tunnelLen * 0.5 + 0.64);
        tunnel.add(tHazard);

        for (let tz = -10.5; tz <= 10.5; tz += 7) {
          const rTop = new THREE.Mesh(tunnelRibRoofGeo, concreteCapMat);
          rTop.position.set(0, 10.35, tz);
          tunnel.add(rTop);
          for (const side of [-1, 1]) {
            const rSide = new THREE.Mesh(tunnelRibWallGeo, concreteCapMat);
            rSide.position.set(side * 7.1, 5.4, tz);
            tunnel.add(rSide);
          }
          const fixture = new THREE.Mesh(tunnelLampFixtureGeo, tunnelStripMat);
          fixture.position.set(0, 10.05, tz);
          const glow = new THREE.Mesh(tunnelLampGlowGeo, tunnelGlowMat);
          glow.rotation.x = Math.PI / 2;
          glow.position.set(0, 9.88, tz);
          tunnel.add(fixture, glow);
        }
        seg.add(tunnel);
      }

      // 8. Stylized Pixar Multi-Cluster Foliage Trees Peeking Over Graffiti Brick Walls
      if (i !== 7) {
        for (const side of [-1, 1]) {
          const tz = (i % 2 === 0 ? -1 : 1) * 8.5;
          const tx = side * 9.15;
          const treeGroup = new THREE.Group();
          treeGroup.position.set(tx, 0.15, tz);

          // Soft dark ground contact shadow disc beneath tree base
          const treeShadow = new THREE.Mesh(treeShadowGeo, treeShadowMat);
          treeShadow.rotation.x = -Math.PI / 2;
          treeShadow.position.y = 0.025;
          treeShadow.renderOrder = 1;
          treeGroup.add(treeShadow);

          // Slightly tapered textured brown bark trunk + flared root base
          const rootFlare = new THREE.Mesh(rootFlareGeo, barkMat);
          rootFlare.position.y = 0.28;
          rootFlare.receiveShadow = true;
          const trunk = new THREE.Mesh(trunkGeo, barkMat);
          trunk.position.y = 2.4;
          trunk.rotation.z = side * 0.03;
          trunk.castShadow = true;
          trunk.receiveShadow = true;
          treeGroup.add(rootFlare, trunk);

          // 6 overlapping rounded foliage clusters with bottom-to-top olive -> emerald -> warm lime gradient
          const bMat = foliageBottomMats[(i + (side > 0 ? 1 : 0)) % foliageBottomMats.length];
          const mMat = foliageMidMats[(i + (side > 0 ? 0 : 1)) % foliageMidMats.length];
          const tMat = foliageTopMats[(i + (side > 0 ? 1 : 0)) % foliageTopMats.length];

          const clusters = [
            // Bottom shaded olive-green clusters
            { pos: [-side * 1.12, 4.95, 0.72], scale: [1.55, 1.18, 1.48], rot: [0.2, 0.4, 0.1], mat: bMat },
            { pos: [side * 0.92, 5.05, -0.78], scale: [1.48, 1.15, 1.42], rot: [-0.15, 1.1, 0.2], mat: bMat },
            // Mid lush emerald-green canopy body
            { pos: [side * 0.06, 5.85, 0.12], scale: [1.85, 1.42, 1.78], rot: [0.1, 0.7, -0.1], mat: mMat },
            { pos: [-side * 0.85, 5.75, -0.82], scale: [1.38, 1.2, 1.38], rot: [0.3, -0.5, 0.15], mat: mMat },
            // Top sunlit bright warm lime-green crown clusters
            { pos: [side * 0.42, 6.82, 0.28], scale: [1.35, 1.08, 1.28], rot: [-0.2, 0.9, 0.12], mat: tMat },
            { pos: [-side * 0.52, 6.62, 0.55], scale: [1.12, 0.95, 1.12], rot: [0.25, 1.5, -0.15], mat: tMat },
          ];
          for (const cl of clusters) {
            const mesh = new THREE.Mesh(foliageClusterGeo, cl.mat);
            mesh.position.set(cl.pos[0], cl.pos[1], cl.pos[2]);
            mesh.scale.set(cl.scale[0], cl.scale[1], cl.scale[2]);
            mesh.rotation.set(cl.rot[0], cl.rot[1], cl.rot[2]);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            treeGroup.add(mesh);
          }
          seg.add(treeGroup);

          // Multi-cluster stylized bush peeking above the retaining wall
          const bushBase = new THREE.Mesh(foliageClusterGeo, bMat);
          bushBase.position.set(side * 8.55, 4.42, -tz * 0.5);
          bushBase.scale.set(1.18, 0.82, 1.48);
          bushBase.receiveShadow = true;
          const bushTop = new THREE.Mesh(foliageClusterGeo, tMat);
          bushTop.position.set(side * 8.42, 4.92, -tz * 0.5 + 0.22);
          bushTop.scale.set(0.86, 0.64, 1.05);
          bushTop.castShadow = true;
          seg.add(bushBase, bushTop);
        }
      }

      // 9. Street Clotheslines Spanning High Between Buildings
      if (i === 1 || i === 5) {
        const lineY = 14.5;
        const wire = new THREE.Mesh(clotheslineGeo, steelDarkMat);
        wire.position.set(0, lineY, 0);
        seg.add(wire);
        for (let c = 0; c < 4; c++) {
          const cx = -4.5 + c * 3.0;
          const cloth = new THREE.Mesh(clothGeo, laundryMats[(i + c) % laundryMats.length]);
          cloth.position.set(cx, lineY - 0.72, 0);
          cloth.rotation.z = Math.sin(c * 1.7) * 0.1;
          seg.add(cloth);
        }
      }

      // 10. Stylized Buildings (Normal+Roughness PBR) + Water Towers, Fire Escapes & Striped Awnings
      for (const side of [-1, 1]) {
        for (let b = 0; b < 2; b++) {
          const bW = 8.0 + ((i * 3 + b * 5) % 4);
          const bH = 14 + ((i * 5 + b * 9 + (side > 0 ? 4 : 0)) % 14);
          const bD = 13.0 + ((i * 5 + b * 3) % 4);
          const matIdx = (i + b * 2 + (side > 0 ? 1 : 0)) % buildingMaterials.length;
          const bMat = buildingMaterials[matIdx];

          const bx = side * (13.3 + bW * 0.48);
          const bz = b === 0 ? -9.2 : 9.2;
          const innerFaceX = bx - side * (bW * 0.5);

          const bMesh = new THREE.Mesh(unitBoxGeo, bMat);
          bMesh.scale.set(bW, bH, bD);
          bMesh.position.set(bx, bH * 0.5, bz);
          bMesh.receiveShadow = true;
          seg.add(bMesh);

          const parapet = new THREE.Mesh(unitBoxGeo, roofParapetMat);
          parapet.scale.set(bW + 0.65, 0.85, bD + 0.65);
          parapet.position.set(bx, bH + 0.4, bz);
          seg.add(parapet);

          const awMat = awningMats[(i + b + (side > 0 ? 1 : 0)) % awningMats.length];
          const awning = new THREE.Mesh(awningGeo, awMat);
          awning.position.set(innerFaceX - side * 0.55, 6.3, bz);
          awning.rotation.z = side * 0.36;
          seg.add(awning);

          if ((i + b) % 2 === 0) {
            for (const fy of [9.6, 13.2]) {
              if (fy < bH - 1.5) {
                const plat = new THREE.Mesh(firePlatformGeo, steelDarkMat);
                plat.position.set(innerFaceX - side * 0.55, fy, bz + 1.5);
                const rail = new THREE.Mesh(fireRailGeo, steelDarkMat);
                rail.position.set(innerFaceX - side * 1.05, fy + 0.38, bz + 1.5);
                seg.add(plat, rail);
              }
            }
            if (bH > 15.5) {
              const ladder = new THREE.Mesh(fireLadderGeo, steelDarkMat);
              ladder.position.set(innerFaceX - side * 0.78, 11.4, bz + 1.5);
              ladder.rotation.x = 0.48;
              seg.add(ladder);
            }
          }

          if ((i + b) % 3 === 0) {
            const wt = new THREE.Group();
            wt.position.set(bx - side * 1.1, bH + 0.8, bz - 1.2);
            for (const lx of [-0.95, 0.95]) {
              for (const lz of [-0.95, 0.95]) {
                const leg = new THREE.Mesh(towerLegGeo, woodRoofMat);
                leg.position.set(lx, 1.1, lz);
                wt.add(leg);
              }
            }
            const tank = new THREE.Mesh(towerTankGeo, woodTowerMat);
            tank.position.y = 3.45;
            const roof = new THREE.Mesh(towerRoofGeo, woodRoofMat);
            roof.position.y = 5.45;
            wt.add(tank, roof);
            seg.add(wt);
          } else {
            const hvac = new THREE.Mesh(hvacUnitGeo, hvacMat);
            hvac.position.set(bx - side * (bW * 0.15), bH + 1.3, bz + 1.2);
            seg.add(hvac);

            if ((i + b) % 2 === 1) {
              const dish = new THREE.Mesh(dishBowlGeo, dishMat);
              dish.position.set(bx - side * (bW * 0.22), bH + 1.65, bz - 2.2);
              dish.rotation.set(0.7, side * 0.6, 0.5);
              seg.add(dish);
            }
          }
        }
      }

      this.scene.add(seg);
      this.segments.push(seg);
    }
  }

  resetCycle() {
    this.cycleTime = 0;
    this.nightFactor = 0;
    this.currentPhaseName = 'DAY';
  }

  cyclePhaseManual() {
    const phases = DAY_CYCLE.phases;
    const step = DAY_CYCLE.periodSeconds / phases.length;
    const curIdx = Math.floor(this.cycleTime / step) % phases.length;
    const nextIdx = (curIdx + 1) % phases.length;
    this.cycleTime = nextIdx * step + 0.5;
    return phases[nextIdx].name;
  }

  triggerShake(intensity = 0.4, duration = 0.3) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  update(dt, speed, playerPos, isJetpack, isPlaying, distance = 0, isGameOver = false) {
    this._elapsed += dt;
    updateCurvedWorld(distance, isPlaying, this._elapsed, isJetpack);

    if (speed > 0) {
      for (const seg of this.segments) {
        seg.position.z += speed * dt;
        if (seg.position.z > 32) {
          seg.position.z -= SEGMENT_COUNT * SEGMENT_LENGTH;
        }
      }
    }

    if (isPlaying) {
      this.cycleTime = (this.cycleTime + dt) % DAY_CYCLE.periodSeconds;
    } else if (!isGameOver) {
      this.cycleTime = THREE.MathUtils.lerp(this.cycleTime, 0, Math.min(1, dt * 1.5));
    }

    const phases = DAY_CYCLE.phases;
    const norm = (this.cycleTime / DAY_CYCLE.periodSeconds) * phases.length;
    const idxA = Math.floor(norm) % phases.length;
    const idxB = (idxA + 1) % phases.length;
    const t = norm - Math.floor(norm);
    const remapped = THREE.MathUtils.clamp((t - 0.35) / 0.65, 0, 1);
    const blend = remapped * remapped * (3 - 2 * remapped);

    const pA = phases[idxA];
    const pB = phases[idxB];

    // Sky top & exact horizon-matched linear THREE.Fog interpolation
    this._c1.setHex(pA.skyTop);
    this._c2.setHex(pB.skyTop);
    this.scene.background.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.skyFog);
    this._c2.setHex(pB.skyFog);
    this.scene.fog.color.copy(this._c1).lerp(this._c2, blend);
    this.scene.fog.near = THREE.MathUtils.lerp(pA.fogNear, pB.fogNear, blend);
    this.scene.fog.far = THREE.MathUtils.lerp(pA.fogFar, pB.fogFar, blend);

    // Directional Sun & Hemisphere Bounce Lighting
    this._c1.setHex(pA.sunColor);
    this._c2.setHex(pB.sunColor);
    this.sunLight.color.copy(this._c1).lerp(this._c2, blend);
    this.sunLight.intensity = THREE.MathUtils.lerp(pA.sunIntensity, pB.sunIntensity, blend);

    this._c1.setHex(pA.hemiSky);
    this._c2.setHex(pB.hemiSky);
    this.hemiLight.color.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.hemiGround);
    this._c2.setHex(pB.hemiGround);
    this.hemiLight.groundColor.copy(this._c1).lerp(this._c2, blend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(pA.hemiIntensity, pB.hemiIntensity, blend);

    this.nightFactor = THREE.MathUtils.lerp(pA.nightFactor, pB.nightFactor, blend);
    if (this.nightFactor < 0.22) this.currentPhaseName = 'DAY';
    else if (this.nightFactor < 0.72) this.currentPhaseName = 'SUNSET';
    else this.currentPhaseName = 'NIGHT';

    const sunsetPeak = Math.sin(this.nightFactor * Math.PI);
    // Keep ambient IBL low enough that DirectionalLight shadows pop cleanly on tracks, walls, and trains
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.36, 0.16, this.nightFactor);
    // Calibrated ACESFilmic exposure: vibrant sunlit contrast without blowing out highlights
    this.renderer.toneMappingExposure = 0.95 + sunsetPeak * 0.05 - this.nightFactor * 0.04;

    this.rimLight.color.setHex(sunsetPeak > 0.4 ? 0xffb880 : this.nightFactor > 0.65 ? 0x7baeff : 0xc8e6ff);
    this.rimLight.intensity = 0.24 + sunsetPeak * 0.12 - this.nightFactor * 0.06;

    // Sun positioned diagonally right with sharp PCF shadows focused directly ahead of the player
    const sunElev = THREE.MathUtils.lerp(0.54, -0.14, this.nightFactor);
    const sunAzim = THREE.MathUtils.lerp(0.38, 0.16, this.nightFactor);
    this._sunDir.set(sunAzim, sunElev, -0.78).normalize();

    const lightHeight = this.nightFactor > 0.72 ? 30 : THREE.MathUtils.lerp(34, 17, sunsetPeak);
    const lightX = (this.nightFactor > 0.72 ? -18 : 22) + playerPos.x * 0.4;
    this.sunLight.position.set(lightX, lightHeight, 8);
    this.sunLight.target.position.set(playerPos.x * 0.4, 0, -14);
    this.sunLight.target.updateMatrixWorld();

    if (this.cloudMat) {
      this._c1.setHex(0xffffff);
      this._c2.setHex(sunsetPeak > 0.35 ? 0xffc899 : 0x263858);
      this.cloudMat.color.copy(this._c1).lerp(this._c2, Math.max(sunsetPeak * 0.65, this.nightFactor * 0.85));
      this.cloudMat.emissiveIntensity = THREE.MathUtils.lerp(0.24, 0.04, this.nightFactor);
    }
    if (this.clouds) {
      for (const c of this.clouds) {
        c.group.position.x = c.baseX + Math.sin(this._elapsed * 0.18 + c.phase) * 3.5;
      }
    }

    const u = this.skyMat.uniforms;
    u.uTime.value = this._elapsed;
    u.uNightFactor.value = this.nightFactor;
    u.uTopColor.value.copy(this.scene.background).multiplyScalar(0.84);
    u.uMidColor.value.copy(this.scene.background).lerp(this.scene.fog.color, 0.45);
    // Exact match between sky horizon & THREE.Fog color
    u.uHorizonColor.value.copy(this.scene.fog.color);
    u.uSunDir.value.copy(this._sunDir);
    u.uSunColor.value.copy(this.sunLight.color);
    u.uSunVisibility.value = THREE.MathUtils.clamp(1.0 - (this.nightFactor - 0.35) * 1.9, 0, 1);

    const moonAlpha = THREE.MathUtils.clamp((this.nightFactor - 0.42) / 0.45, 0, 1);
    this.moonMat.opacity = moonAlpha;
    this.moonMesh.visible = moonAlpha > 0.02;
    this.moonMesh.position.y = THREE.MathUtils.lerp(24, 56, moonAlpha);
    if (this.moonHalo) {
      this.moonHalo.visible = moonAlpha > 0.02;
      this.moonHalo.position.copy(this.moonMesh.position);
      this.moonHaloMat.opacity = moonAlpha * 0.55;
    }
    this.starMat.opacity = moonAlpha * 0.85;

    for (const m of this.lampMaterials) {
      m.emissiveIntensity = 0.25 + this.nightFactor * 2.25;
    }
    for (const hm of this.lampHaloMaterials) {
      hm.opacity = 0.06 + this.nightFactor * 0.58;
    }
    for (const m of this.windowMaterials) {
      m.emissiveIntensity = 0.04 + this.nightFactor * 0.92;
    }

    // Frame Jake clearly in the lower-third of the viewport with unobstructed 3-lane sightlines
    const targetCamX = playerPos.x * 0.64;
    const targetCamY = isJetpack ? playerPos.y + 4.3 : Math.max(5.55, playerPos.y + 5.25);
    const targetCamZ = isJetpack ? 11.4 : 8.95;

    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const amt = this.shakeIntensity * (this.shakeTime > 0 ? 1 : 0);
      shakeX = (Math.random() - 0.5) * amt;
      shakeY = (Math.random() - 0.5) * amt;
      this.shakeIntensity *= Math.exp(-5.0 * dt);
    }

    if (isGameOver) {
      // Keep camera framed cleanly on Jake's recoil pose instead of swinging into Menu orbit
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 6)) + shakeX;
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, Math.max(4.85, playerPos.y + 4.55), Math.min(1, dt * 6)) + shakeY;
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, playerPos.z + 8.6, Math.min(1, dt * 6));
      this.camera.lookAt(playerPos.x * 0.55, playerPos.y + 1.65, playerPos.z - 8);
    } else if (!isPlaying) {
      const sway = Math.sin(this._elapsed * 0.8) * 0.7;
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, sway + 1.25, Math.min(1, dt * 3));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 3.4, Math.min(1, dt * 3));
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, 6.4, Math.min(1, dt * 3));
      this.camera.lookAt(0, 1.85, -2.5);
    } else {
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 9)) + shakeX;
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 7)) + shakeY;
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, targetCamZ, Math.min(1, dt * 6));
      this.camera.lookAt(
        playerPos.x * 0.44,
        isJetpack ? playerPos.y - 0.5 : playerPos.y + 2.45,
        -18
      );
    }

    this.skyGroup.position.set(this.camera.position.x, 0, this.camera.position.z);

    const desiredFov = this.baseFov + (isJetpack ? 11 : Math.min(9, Math.max(0, (speed - 24) * 0.26)));
    if (Math.abs(this.camera.fov - desiredFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, desiredFov, Math.min(1, dt * 5));
      this.camera.updateProjectionMatrix();
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.container.clientWidth;
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    for (const g of this._disposableGeos) g.dispose();
    for (const m of this._disposableMats) m.dispose();
    this._disposableGeos = [];
    this._disposableMats = [];
    if (this._envRT) {
      this._envRT.dispose();
      this._envRT = null;
    }
    this.scene.environment = null;
    this.renderer.dispose();
  }
}
