import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DAY_CYCLE, LANES } from './config.js';
import { applyCurvedWorld, updateCurvedWorld } from './curvedWorld.js';

const SEGMENT_LENGTH = 36;
const SEGMENT_COUNT = 8;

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

    // Bright azure sunlit sky matching photo-2.jpg
    vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(-0.04, 0.26, h));
    sky = mix(sky, uTopColor, smoothstep(0.18, 0.76, h));

    float horizonBand = exp(-abs(dir.y) * 8.0);
    sky = mix(sky, uHorizonColor * 1.08, horizonBand * 0.45);

    vec3 sDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sDir), 0.0);
    float mieWide = pow(sunDot, 5.0) * 0.34;
    float mieTight = pow(sunDot, 36.0) * 0.56;
    float sunDisk = smoothstep(0.996, 0.9988, sunDot) * 2.1;
    sky += uSunColor * (mieWide + mieTight + sunDisk) * uSunVisibility;

    // Soft stylized cartoon clouds in sky backdrop
    if (dir.y > 0.02) {
      vec2 cloudUV = dir.xz / (dir.y + 0.28) * 1.15 + vec2(uTime * 0.009, uTime * 0.004);
      float n = fbm(cloudUV);
      float cloudMask = smoothstep(0.49, 0.72, n) * smoothstep(0.02, 0.16, dir.y) * (1.0 - smoothstep(0.66, 0.98, dir.y) * 0.35);
      vec3 cloudLit = mix(vec3(1.0, 0.995, 0.98), uSunColor * 1.12, 0.25 + pow(sunDot, 3.0) * 0.4);
      vec3 cloudNight = vec3(0.12, 0.18, 0.32);
      vec3 cloudCol = mix(cloudLit, cloudNight, uNightFactor * 0.88);
      sky = mix(sky, cloudCol, cloudMask * mix(0.84, 0.28, uNightFactor));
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

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(DAY_CYCLE.phases[0].skyTop);
    this.scene.fog = new THREE.FogExp2(DAY_CYCLE.phases[0].skyFog, 0.0046);

    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.2, 260);
    this.camera.position.set(0, 6.0, 10.2);
    this.camera.lookAt(0, 2.2, -14);
    this.baseFov = 62;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this._envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this._envRT.texture;
    this.scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    // Bright sunny Pixar-arcade lighting matching photo-2.jpg
    this.hemiLight = new THREE.HemisphereLight(0xbbe6ff, 0x9e7d57, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff8e4, 1.85);
    this.sunLight.position.set(22, 40, 18);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 110;
    this.sunLight.shadow.camera.left = -18;
    this.sunLight.shadow.camera.right = 18;
    this.sunLight.shadow.camera.top = 24;
    this.sunLight.shadow.camera.bottom = -28;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.target.position.set(0, 0, -10);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x9cd8ff, 0.45);
    this.rimLight.position.set(-18, 16, -24);
    this.scene.add(this.rimLight);

    this.cloudMat = null;
    this._buildSkyObjects();

    this.segments = [];
    this.lampMaterials = [];
    this.lampHaloMaterials = [];
    this.windowMaterials = [];
    this.beaconMaterials = [];
    this._buildTrackSegments();

    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
    this._sunDir = new THREE.Vector3(0.28, 0.45, -0.84).normalize();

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
          uMidColor: { value: new THREE.Color(0x69c7ff) },
          uHorizonColor: { value: new THREE.Color(0xd2efff) },
          uSunDir: { value: new THREE.Vector3(0.26, 0.36, -0.9).normalize() },
          uSunColor: { value: new THREE.Color(0xfff5d1) },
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

    // Big Fluffy Pixar-Style 3D Cartoon Clouds floating in the sky (photo-2.jpg!)
    this.cloudMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xdff2ff,
        emissiveIntensity: 0.32,
        roughness: 0.92,
        metalness: 0.0,
        fog: false,
      }),
      false
    );
    const puffGeo = this._trackGeo(new THREE.SphereGeometry(1, 14, 10));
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

    // Moon & Stars at Night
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

    const starCount = 240;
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
    // --- Shared Studio-Art Curved-World Materials ---
    const trackLaneMat = this._trackMat(
      new THREE.MeshStandardMaterial({ map: this.textures.trackLane, roughness: 0.78, metalness: 0.08 })
    );
    const ballastShoulderMat = this._trackMat(
      new THREE.MeshStandardMaterial({ map: this.textures.ballastShoulder, roughness: 0.88, metalness: 0.04 })
    );
    const railHeadMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xeef5fc, roughness: 0.18, metalness: 0.9 })
    );
    const railBaseMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0x614f41, roughness: 0.68, metalness: 0.45 })
    );
    const sideGroundMat = this._trackMat(
      new THREE.MeshStandardMaterial({ map: this.textures.asphalt, roughness: 0.85, metalness: 0.04 })
    );
    const curbMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd1c7b8, roughness: 0.76, metalness: 0.04 })
    );
    const wallMat = this._trackMat(
      new THREE.MeshStandardMaterial({ map: this.textures.wall, roughness: 0.78, metalness: 0.04 })
    );
    const concreteCapMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd9cfc0, roughness: 0.76, metalness: 0.04 })
    );

    const steelDarkMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x2a3441, roughness: 0.46, metalness: 0.68 }));
    const steelGalvMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x768696, roughness: 0.36, metalness: 0.72 }));
    const tunnelMat = this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.tunnel, roughness: 0.82, metalness: 0.06 }));
    const hazardStripeMat = this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.barrierYellow, roughness: 0.5, metalness: 0.12 }));

    const lampMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffc65c, emissiveIntensity: 0.35, roughness: 0.22 })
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
      new THREE.MeshStandardMaterial({ color: 0x22e564, emissive: 0x16c754, emissiveIntensity: 1.8, roughness: 0.2 })
    );
    const signalRedMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.4, roughness: 0.2 })
    );
    const beaconMat = this._trackMat(new THREE.MeshBasicMaterial({ color: 0xff2d20 }));
    this.beaconMaterials.push(beaconMat);

    // Orange & White Traffic Cone Materials (straight from photo-2.jpg!)
    const coneOrangeMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.45 }));
    const coneWhiteMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));

    // Vibrant Pixar Cartoon Foliage & Ivy Vines (photo-2.jpg!)
    const barkMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x7c4f2b, roughness: 0.88 }));
    const foliageMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x4db83a, roughness: 0.72 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x64c93e, roughness: 0.7 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x7ed446, roughness: 0.72 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x3b9d34, roughness: 0.76 })),
    ];
    const ivyMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x48b03a, roughness: 0.74 }));

    // User's Nano Banana Building Facades (photo-1.jpg + teal/gold variants)
    const buildingMaterials = (this.textures.buildingVariants || []).map((v) => {
      const mat = this._trackMat(
        new THREE.MeshStandardMaterial({
          map: v.map,
          color: v.tint ?? 0xffffff,
          roughness: 0.72,
          metalness: 0.06,
          emissive: new THREE.Color(0xfff1cc),
          emissiveMap: v.emissiveMap,
          emissiveIntensity: 0.04,
        })
      );
      this.windowMaterials.push(mat);
      return mat;
    });

    const roofParapetMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xdfd3be, roughness: 0.78 }));
    const hvacMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xd6dce2, roughness: 0.5, metalness: 0.25 }));
    const woodTowerMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x9b6b3e, roughness: 0.84 }));
    const woodRoofMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x6e4a2d, roughness: 0.82 }));
    const dishMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0xe6edf4, roughness: 0.38, metalness: 0.3 }));
    const awningMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningRed, roughness: 0.7 })),
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningYellow, roughness: 0.7 })),
      this._trackMat(new THREE.MeshStandardMaterial({ map: this.textures.awningTeal, roughness: 0.7 })),
    ];
    const laundryMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xff5a4f, roughness: 0.8, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xffd43b, roughness: 0.8, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.8, side: THREE.DoubleSide })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide })),
    ];

    // --- Shared Subdivided Geometries (smooth Curved-World bending!) ---
    const Z_SEGS = 18;
    const laneGroundGeo = this._trackGeo(new THREE.PlaneGeometry(3.2, SEGMENT_LENGTH, 1, Z_SEGS));
    const shoulderGeo = this._trackGeo(new THREE.PlaneGeometry(1.9, SEGMENT_LENGTH, 1, Z_SEGS));
    const sidewalkGeo = this._trackGeo(new THREE.BoxGeometry(28, 0.5, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const curbGeo = this._trackGeo(new THREE.BoxGeometry(1.15, 0.42, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallGeo = this._trackGeo(new THREE.BoxGeometry(0.65, 4.1, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallCapGeo = this._trackGeo(new THREE.BoxGeometry(0.92, 0.28, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const pilasterGeo = this._trackGeo(new THREE.BoxGeometry(0.95, 4.2, 0.88));

    const railBaseGeo = this._trackGeo(new THREE.BoxGeometry(0.15, 0.06, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const railHeadGeo = this._trackGeo(new THREE.BoxGeometry(0.1, 0.095, SEGMENT_LENGTH, 1, 1, Z_SEGS));

    // Traffic Cone & Ivy Geometries
    const coneBaseGeo = this._trackGeo(new THREE.BoxGeometry(0.5, 0.07, 0.5));
    const coneBodyGeo = this._trackGeo(new THREE.ConeGeometry(0.2, 0.62, 10));
    const coneRingGeo = this._trackGeo(new THREE.CylinderGeometry(0.105, 0.145, 0.14, 10));
    const ivyBlobGeo = this._trackGeo(new THREE.DodecahedronGeometry(0.55, 1));
    const ivyVineGeo = this._trackGeo(new THREE.CapsuleGeometry(0.18, 0.9, 5, 8));

    // Slim Side Streetlamp (keeps open blue sky clean like photo-2.jpg!)
    const lampPostGeo = this._trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 5.2, 8));
    const lampArmGeo = this._trackGeo(new THREE.BoxGeometry(1.3, 0.1, 0.1));
    const lampLensGeo = this._trackGeo(new THREE.SphereGeometry(0.22, 10, 8));
    const lampHaloGeo = this._trackGeo(new THREE.PlaneGeometry(3.0, 3.0));

    // Signal & Tree Geometries
    const sigPoleGeo = this._trackGeo(new THREE.CylinderGeometry(0.1, 0.12, 4.4, 8));
    const sigBoxGeo = this._trackGeo(new THREE.BoxGeometry(0.5, 1.38, 0.38));
    const sigLensGeo = this._trackGeo(new THREE.SphereGeometry(0.14, 10, 8));

    const trunkGeo = this._trackGeo(new THREE.CylinderGeometry(0.24, 0.36, 4.6, 8));
    const canopyLgGeo = this._trackGeo(new THREE.SphereGeometry(2.05, 14, 12));
    const canopyMdGeo = this._trackGeo(new THREE.SphereGeometry(1.5, 12, 10));
    const bushGeo = this._trackGeo(new THREE.SphereGeometry(1.0, 10, 8));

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

    // Building & Iconic photo-2.jpg Rooftop Prop Geometries (Water Tower, Fire Escapes, Awnings, Dish, Clothesline)
    const unitBoxGeo = this._trackGeo(new THREE.BoxGeometry(1, 1, 1, 1, 1, 6));
    const hvacUnitGeo = this._trackGeo(new THREE.BoxGeometry(2.1, 1.1, 1.8));
    const towerTankGeo = this._trackGeo(new THREE.CylinderGeometry(1.55, 1.65, 2.8, 12));
    const towerRoofGeo = this._trackGeo(new THREE.ConeGeometry(1.88, 1.25, 12));
    const towerLegGeo = this._trackGeo(new THREE.BoxGeometry(0.18, 2.2, 0.18));
    const dishBowlGeo = this._trackGeo(new THREE.SphereGeometry(0.9, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45));
    const awningGeo = this._trackGeo(new THREE.BoxGeometry(1.35, 0.16, 4.6));
    const firePlatformGeo = this._trackGeo(new THREE.BoxGeometry(1.1, 0.1, 4.2));
    const fireRailGeo = this._trackGeo(new THREE.BoxGeometry(0.08, 0.72, 4.2));
    const fireLadderGeo = this._trackGeo(new THREE.BoxGeometry(0.1, 3.8, 0.12));
    const clotheslineGeo = this._trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 26.5, 5));
    clotheslineGeo.rotateZ(Math.PI / 2);
    const clothGeo = this._trackGeo(new THREE.PlaneGeometry(0.95, 1.35));

    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const seg = new THREE.Group();
      seg.position.z = 18 - i * SEGMENT_LENGTH;

      // 1. Hand-Painted 3-Lane Track Bed + Warm Sunlit Sand/Gravel Shoulders
      for (const lx of LANES) {
        const laneBed = new THREE.Mesh(laneGroundGeo, trackLaneMat);
        laneBed.rotation.x = -Math.PI / 2;
        laneBed.position.set(lx, 0, 0);
        laneBed.receiveShadow = true;
        seg.add(laneBed);
      }
      for (const side of [-1, 1]) {
        const shoulder = new THREE.Mesh(shoulderGeo, ballastShoulderMat);
        shoulder.rotation.x = -Math.PI / 2;
        shoulder.position.set(side * 5.75, -0.005, 0);
        shoulder.receiveShadow = true;
        seg.add(shoulder);
      }

      // 2. Concrete Curbs, Terracotta Graffiti Brick Retaining Walls & Cascading Green Ivy!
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
          const pilaster = new THREE.Mesh(pilasterGeo, concreteCapMat);
          pilaster.position.set(side * 7.62, 2.1, pz);
          pilaster.castShadow = true;
          pilaster.receiveShadow = true;
          seg.add(pilaster);
        }

        // Cascading green ivy vines hanging over top of the brick walls (photo-2.jpg!)
        if (i !== 7) {
          for (const iz of [-7, 8]) {
            const ivyTop = new THREE.Mesh(ivyBlobGeo, ivyMat);
            ivyTop.position.set(side * 7.45, 4.35, iz);
            ivyTop.scale.set(0.95, 0.72, 1.35);
            const vine1 = new THREE.Mesh(ivyVineGeo, ivyMat);
            vine1.position.set(side * 7.26, 3.65, iz - 0.35);
            vine1.rotation.z = side * 0.12;
            const vine2 = new THREE.Mesh(ivyVineGeo, ivyMat);
            vine2.position.set(side * 7.26, 3.4, iz + 0.3);
            vine2.scale.set(0.85, 1.2, 0.85);
            seg.add(ivyTop, vine1, vine2);
          }

          // Bright orange-and-white safety traffic cones along track curb (photo-2.jpg!)
          if ((i + (side > 0 ? 1 : 0)) % 2 === 0) {
            for (const cz of [-6, 10]) {
              const coneGroup = new THREE.Group();
              coneGroup.position.set(side * 6.62, 0.42, cz);
              const base = new THREE.Mesh(coneBaseGeo, coneOrangeMat);
              base.position.y = 0.035;
              const body = new THREE.Mesh(coneBodyGeo, coneOrangeMat);
              body.position.y = 0.36;
              body.castShadow = true;
              const stripe = new THREE.Mesh(coneRingGeo, coneWhiteMat);
              stripe.position.y = 0.4;
              coneGroup.add(base, body, stripe);
              seg.add(coneGroup);
            }
          }
        }
      }

      // 3. Gleaming 3D Steel Rails
      for (const lx of LANES) {
        for (const rOff of [-0.82, 0.82]) {
          const rBase = new THREE.Mesh(railBaseGeo, railBaseMat);
          rBase.position.set(lx + rOff, 0.03, 0);
          seg.add(rBase);

          const rHead = new THREE.Mesh(railHeadGeo, railHeadMat);
          rHead.position.set(lx + rOff, 0.095, 0);
          seg.add(rHead);
        }
      }

      // 4. Clean Side Wall Streetlamps (NO sky-blocking overhead truss gantries!)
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

      // 5. Crisp Trackside Railway Signals (photo-2.jpg!)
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

      // 6. Sunlit Stone Overpass Bridge (Segment 3) & Tunnel (Segment 7)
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

      // 7. Lush Rounded Pixar Trees Peeking Over Graffiti Brick Walls (photo-2.jpg!)
      if (i !== 7) {
        for (const side of [-1, 1]) {
          const tz = (i % 2 === 0 ? -1 : 1) * 8.5;
          const tx = side * 9.15;
          const treeGroup = new THREE.Group();
          treeGroup.position.set(tx, 0.4, tz);

          const trunk = new THREE.Mesh(trunkGeo, barkMat);
          trunk.position.y = 2.3;
          trunk.castShadow = true;
          treeGroup.add(trunk);

          const fMat1 = foliageMats[(i + (side > 0 ? 1 : 0)) % foliageMats.length];
          const fMat2 = foliageMats[(i + 2) % foliageMats.length];

          const crown1 = new THREE.Mesh(canopyLgGeo, fMat1);
          crown1.position.set(0, 5.7, 0);
          crown1.scale.set(1.06, 0.92, 1.06);
          crown1.castShadow = true;

          const crown2 = new THREE.Mesh(canopyMdGeo, fMat2);
          crown2.position.set(-side * 1.15, 5.2, 0.85);

          const crown3 = new THREE.Mesh(canopyMdGeo, fMat1);
          crown3.position.set(side * 0.75, 6.65, -0.65);
          crown3.scale.set(0.88, 0.85, 0.88);

          treeGroup.add(crown1, crown2, crown3);
          seg.add(treeGroup);

          const bush = new THREE.Mesh(bushGeo, foliageMats[(i + 3) % foliageMats.length]);
          bush.position.set(side * 8.55, 4.45, -tz * 0.5);
          bush.scale.set(1.15, 0.85, 1.45);
          seg.add(bush);
        }
      }

      // 8. Colorful Street Clotheslines Spanning High Between Buildings (photo-2.jpg detail!)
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

      // 9. User's Nano Banana Buildings + Rooftop Water Towers, Fire Escapes & Striped Awnings!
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

          // Cream architectural stone cornice parapet
          const parapet = new THREE.Mesh(unitBoxGeo, roofParapetMat);
          parapet.scale.set(bW + 0.65, 0.85, bD + 0.65);
          parapet.position.set(bx, bH + 0.4, bz);
          seg.add(parapet);

          // 3D Striped Shop Awning jutting out above the brick wall level (photo-1 & photo-2!)
          const awMat = awningMats[(i + b + (side > 0 ? 1 : 0)) % awningMats.length];
          const awning = new THREE.Mesh(awningGeo, awMat);
          awning.position.set(innerFaceX - side * 0.55, 6.3, bz);
          awning.rotation.z = side * 0.36;
          seg.add(awning);

          // 3D Black Iron Fire-Escape Balconies on alternating buildings (photo-2.jpg!)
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

          // Iconic Wooden Rooftop Water Tower (photo-2.jpg!)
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
            // Rooftop HVAC + Satellite Dish (photo-2.jpg!)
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

  update(dt, speed, playerPos, isJetpack, isPlaying, distance = 0) {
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
    } else {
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

    this._c1.setHex(pA.skyTop);
    this._c2.setHex(pB.skyTop);
    this.scene.background.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.skyFog);
    this._c2.setHex(pB.skyFog);
    this.scene.fog.color.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.sunColor);
    this._c2.setHex(pB.sunColor);
    this.sunLight.color.copy(this._c1).lerp(this._c2, blend);
    this.sunLight.intensity = THREE.MathUtils.lerp(pA.sunIntensity, pB.sunIntensity, blend) * 1.2;

    this._c1.setHex(pA.hemiSky);
    this._c2.setHex(pB.hemiSky);
    this.hemiLight.color.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.hemiGround);
    this._c2.setHex(pB.hemiGround);
    this.hemiLight.groundColor.copy(this._c1).lerp(this._c2, blend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(pA.hemiIntensity, pB.hemiIntensity, blend) * 1.08;

    this.nightFactor = THREE.MathUtils.lerp(pA.nightFactor, pB.nightFactor, blend);
    if (this.nightFactor < 0.22) this.currentPhaseName = 'DAY';
    else if (this.nightFactor < 0.72) this.currentPhaseName = 'SUNSET';
    else this.currentPhaseName = 'NIGHT';

    const sunsetPeak = Math.sin(this.nightFactor * Math.PI);
    this.scene.fog.density = 0.0044 + sunsetPeak * 0.0014 + this.nightFactor * 0.0009;
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.72, 0.28, this.nightFactor);
    this.renderer.toneMappingExposure = 1.15 + sunsetPeak * 0.04 - this.nightFactor * 0.08;

    this.rimLight.color.setHex(sunsetPeak > 0.4 ? 0xffa866 : this.nightFactor > 0.65 ? 0x72a8ff : 0xa8dbff);
    this.rimLight.intensity = 0.4 + sunsetPeak * 0.22 + this.nightFactor * 0.16;

    const sunElev = THREE.MathUtils.lerp(0.56, -0.14, this.nightFactor);
    const sunAzim = THREE.MathUtils.lerp(0.32, 0.14, this.nightFactor);
    this._sunDir.set(sunAzim, sunElev, -0.88).normalize();

    const lightHeight = this.nightFactor > 0.72 ? 32 : THREE.MathUtils.lerp(40, 17, sunsetPeak);
    const lightX = (this.nightFactor > 0.72 ? -18 : 22) + playerPos.x * 0.45;
    this.sunLight.position.set(lightX, lightHeight, 18);
    this.sunLight.target.position.set(playerPos.x * 0.45, 0, -12);
    this.sunLight.target.updateMatrixWorld();

    // Update 3D Cartoon Clouds tint & gentle sky drift
    if (this.cloudMat) {
      this._c1.setHex(0xffffff);
      this._c2.setHex(sunsetPeak > 0.35 ? 0xffc899 : 0x263858);
      this.cloudMat.color.copy(this._c1).lerp(this._c2, Math.max(sunsetPeak * 0.65, this.nightFactor * 0.85));
      this.cloudMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 0.04, this.nightFactor);
    }
    if (this.clouds) {
      for (const c of this.clouds) {
        c.group.position.x = c.baseX + Math.sin(this._elapsed * 0.18 + c.phase) * 3.5;
      }
    }

    const u = this.skyMat.uniforms;
    u.uTime.value = this._elapsed;
    u.uNightFactor.value = this.nightFactor;
    u.uTopColor.value.copy(this.scene.background).multiplyScalar(0.8);
    u.uMidColor.value.copy(this.scene.background).lerp(this.scene.fog.color, 0.42);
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

    // Camera Follow + Dynamic FOV + Shake
    const targetCamX = playerPos.x * 0.68;
    const targetCamY = isJetpack ? playerPos.y + 4.2 : Math.max(5.3, playerPos.y + 5.0);
    const targetCamZ = isJetpack ? 11.4 : 9.1;

    if (!isPlaying) {
      const sway = Math.sin(this._elapsed * 0.8) * 0.7;
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, sway + 1.25, Math.min(1, dt * 3));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 3.4, Math.min(1, dt * 3));
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, 6.4, Math.min(1, dt * 3));
      this.camera.lookAt(0, 1.85, -2.5);
    } else {
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 9));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 7));
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, targetCamZ, Math.min(1, dt * 6));

      let shakeX = 0;
      let shakeY = 0;
      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
        const amt = this.shakeIntensity * (this.shakeTime > 0 ? 1 : 0);
        shakeX = (Math.random() - 0.5) * amt;
        shakeY = (Math.random() - 0.5) * amt;
        this.shakeIntensity *= Math.exp(-5.0 * dt);
      }

      this.camera.position.x += shakeX;
      this.camera.position.y += shakeY;
      this.camera.lookAt(
        playerPos.x * 0.5,
        isJetpack ? playerPos.y - 0.5 : playerPos.y + 2.0,
        -15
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
