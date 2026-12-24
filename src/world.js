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

    // Vibrant sunlit Subway Surfers sky gradient
    vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(-0.04, 0.24, h));
    sky = mix(sky, uTopColor, smoothstep(0.16, 0.78, h));

    // Bright atmospheric horizon haze
    float horizonBand = exp(-abs(dir.y) * 8.5);
    sky = mix(sky, uHorizonColor * 1.1, horizonBand * 0.48);

    // Warm sun disk + Mie glow
    vec3 sDir = normalize(uSunDir);
    float sunDot = max(dot(dir, sDir), 0.0);
    float mieWide = pow(sunDot, 5.0) * 0.36;
    float mieTight = pow(sunDot, 38.0) * 0.62;
    float sunDisk = smoothstep(0.9962, 0.9988, sunDot) * 2.2;
    sky += uSunColor * (mieWide + mieTight + sunDisk) * uSunVisibility;

    // Fluffy stylized cartoon-arcade clouds
    if (dir.y > 0.01) {
      vec2 cloudUV = dir.xz / (dir.y + 0.26) * 1.2 + vec2(uTime * 0.011, uTime * 0.005);
      float n = fbm(cloudUV);
      float cloudMask = smoothstep(0.46, 0.72, n) * smoothstep(0.01, 0.16, dir.y) * (1.0 - smoothstep(0.66, 0.98, dir.y) * 0.35);
      vec3 cloudLit = mix(vec3(1.0, 0.99, 0.97), uSunColor * 1.15, 0.32 + pow(sunDot, 3.0) * 0.45);
      vec3 cloudNight = vec3(0.12, 0.18, 0.32);
      vec3 cloudCol = mix(cloudLit, cloudNight, uNightFactor * 0.88);
      sky = mix(sky, cloudCol, cloudMask * mix(0.76, 0.3, uNightFactor));
    }

    // Crisp twinkling stars at night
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

    // Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(DAY_CYCLE.phases[0].skyTop);
    this.scene.fog = new THREE.FogExp2(DAY_CYCLE.phases[0].skyFog, 0.0052);

    // Camera
    const aspect = container.clientWidth / Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.2, 260);
    this.camera.position.set(0, 6.0, 10.2);
    this.camera.lookAt(0, 2.2, -14);
    this.baseFov = 62;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    // Soft Studio Environment Reflections via PMREMGenerator + RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this._envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this._envRT.texture;
    this.scene.environmentIntensity = 0.78;
    roomEnv.dispose();
    pmrem.dispose();

    // Bright Vibrant Subway Surfers Lighting Rig
    this.hemiLight = new THREE.HemisphereLight(0xbbe4ff, 0x8f7455, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff7e2, 1.75);
    this.sunLight.position.set(22, 38, 16);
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

    // Crisp Rim / Fill Light for energetic character silhouette separation
    this.rimLight = new THREE.DirectionalLight(0x8ed2ff, 0.4);
    this.rimLight.position.set(-18, 16, -24);
    this.scene.add(this.rimLight);

    // Atmospheric Sky Dome + Celestial Objects
    this._buildSkyObjects();

    // Infinite Scrolling Curved-World Track & Stylized Urban Cityscape
    this.segments = [];
    this.lampMaterials = [];
    this.lampHaloMaterials = [];
    this.windowMaterials = [];
    this.beaconMaterials = [];
    this._buildTrackSegments();

    // Scratch colors for smooth lerping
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
          uTopColor: { value: new THREE.Color(0x1f87eb) },
          uMidColor: { value: new THREE.Color(0x6ec5ff) },
          uHorizonColor: { value: new THREE.Color(0xd5eeff) },
          uSunDir: { value: new THREE.Vector3(0.26, 0.36, -0.9).normalize() },
          uSunColor: { value: new THREE.Color(0xfff4cc) },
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

    // Glowing Moon + Halo at Night (un-curved sky layer)
    const moonGeo = this._trackGeo(new THREE.SphereGeometry(5.2, 20, 16));
    this.moonMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xeaf2ff,
        fog: false,
        transparent: true,
        opacity: 0,
      }),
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
      new THREE.PointsMaterial({
        color: 0xeef5ff,
        size: 1.35,
        transparent: true,
        opacity: 0,
        fog: false,
        depthWrite: false,
      }),
      false
    );
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.skyGroup.add(this.stars);
  }

  _buildTrackSegments() {
    // --- Shared Studio-Art Curved-World Materials ---
    const trackLaneMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.trackLane,
        roughness: 0.78,
        metalness: 0.08,
      })
    );

    const ballastShoulderMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.ballastShoulder,
        roughness: 0.88,
        metalness: 0.04,
      })
    );

    const railHeadMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xeaf2fa,
        roughness: 0.18,
        metalness: 0.9,
      })
    );
    const railBaseMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c4b3f,
        roughness: 0.68,
        metalness: 0.45,
      })
    );

    const sideGroundMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.asphalt,
        roughness: 0.88,
        metalness: 0.04,
      })
    );

    const curbMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb8c2ce,
        roughness: 0.76,
        metalness: 0.05,
      })
    );
    const curbSafetyMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffc824,
        roughness: 0.52,
        metalness: 0.05,
      })
    );

    const wallMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.wall,
        roughness: 0.8,
        metalness: 0.04,
      })
    );
    const concreteCapMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc5cdd6,
        roughness: 0.78,
        metalness: 0.05,
      })
    );

    const steelDarkMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.42,
        metalness: 0.74,
      })
    );
    const steelGalvMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x738496,
        roughness: 0.36,
        metalness: 0.78,
      })
    );
    const wireMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x222c38,
        roughness: 0.35,
        metalness: 0.75,
      })
    );
    const insulatorMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e523a,
        roughness: 0.3,
        metalness: 0.15,
      })
    );

    const tunnelMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.tunnel,
        roughness: 0.82,
        metalness: 0.06,
      })
    );
    const bridgeGirderMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x33475b,
        roughness: 0.46,
        metalness: 0.68,
      })
    );
    const hazardStripeMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        map: this.textures.barrierYellow,
        roughness: 0.5,
        metalness: 0.12,
      })
    );

    const lampMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff8dc,
        emissive: 0xffc65c,
        emissiveIntensity: 0.35,
        roughness: 0.22,
      })
    );
    this.lampMaterials.push(lampMat);

    const tunnelStripMat = this._trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f9ff,
        emissive: 0xdbeeff,
        emissiveIntensity: 1.45,
        roughness: 0.2,
      })
    );

    // Curved camera-facing lamp glow disc (curves perfectly with the streetlamps!)
    const lampHaloMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        map: this.textures.glowSprite,
        color: 0xffd275,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.lampHaloMaterials.push(lampHaloMat);

    const lampConeMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffd27d,
        transparent: true,
        opacity: 0.03,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.lampHaloMaterials.push(lampConeMat);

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
      new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 1.6, roughness: 0.2 })
    );
    const signalRedMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.4, roughness: 0.2 })
    );
    const beaconMat = this._trackMat(
      new THREE.MeshBasicMaterial({ color: 0xff2d20 })
    );
    this.beaconMaterials.push(beaconMat);

    // Vibrant Subway Surfers stylized foliage palette
    const barkMat = this._trackMat(new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.9 }));
    const foliageMats = [
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x3ea840, roughness: 0.78 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x52bd48, roughness: 0.76 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x6ac940, roughness: 0.78 })),
      this._trackMat(new THREE.MeshStandardMaterial({ color: 0x2f8f3a, roughness: 0.8 })),
    ];

    // Studio Hand-Painted Stylized Building Materials
    const buildingMaterials = (this.textures.buildingVariants || []).map((v) => {
      const mat = this._trackMat(
        new THREE.MeshStandardMaterial({
          map: v.map,
          color: v.tint ?? 0xffffff,
          roughness: 0.72,
          metalness: 0.08,
          emissive: new THREE.Color(0xfff1cc),
          emissiveMap: v.emissiveMap,
          emissiveIntensity: 0.04,
        })
      );
      this.windowMaterials.push(mat);
      return mat;
    });
    const roofParapetMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0xd4cab8, roughness: 0.78, metalness: 0.06 })
    );
    const hvacMat = this._trackMat(
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.52, metalness: 0.35 })
    );

    // --- Shared Subdivided Geometries (Z-subdivided so Curved-World shader bends like silk!) ---
    const Z_SEGS = 18;
    const laneGroundGeo = this._trackGeo(new THREE.PlaneGeometry(3.2, SEGMENT_LENGTH, 1, Z_SEGS));
    const shoulderGeo = this._trackGeo(new THREE.PlaneGeometry(1.9, SEGMENT_LENGTH, 1, Z_SEGS));
    const sidewalkGeo = this._trackGeo(new THREE.BoxGeometry(28, 0.5, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const curbGeo = this._trackGeo(new THREE.BoxGeometry(0.95, 0.56, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const curbStripGeo = this._trackGeo(new THREE.BoxGeometry(0.18, 0.04, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallGeo = this._trackGeo(new THREE.BoxGeometry(0.65, 3.6, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const wallCapGeo = this._trackGeo(new THREE.BoxGeometry(0.84, 0.24, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const pilasterGeo = this._trackGeo(new THREE.BoxGeometry(0.92, 3.7, 0.85));

    const railBaseGeo = this._trackGeo(new THREE.BoxGeometry(0.15, 0.06, SEGMENT_LENGTH, 1, 1, Z_SEGS));
    const railHeadGeo = this._trackGeo(new THREE.BoxGeometry(0.095, 0.09, SEGMENT_LENGTH, 1, 1, Z_SEGS));

    // Steel truss gantry geometries (raised clear of train-roof camera sightline)
    const mastFlangeGeo = this._trackGeo(new THREE.BoxGeometry(0.42, 11.0, 0.12));
    const mastWebGeo = this._trackGeo(new THREE.BoxGeometry(0.16, 11.0, 0.36));
    const mastFootGeo = this._trackGeo(new THREE.BoxGeometry(0.75, 0.45, 0.75));
    const trussChordGeo = this._trackGeo(new THREE.BoxGeometry(15.1, 0.18, 0.26));
    const trussStrutGeo = this._trackGeo(new THREE.BoxGeometry(0.11, 1.05, 0.11));
    const kneeBraceGeo = this._trackGeo(new THREE.BoxGeometry(0.16, 2.3, 0.16));
    const insulatorGeo = this._trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 0.48, 8));
    const wireGeo = this._trackGeo(new THREE.CylinderGeometry(0.024, 0.024, SEGMENT_LENGTH, 5, Z_SEGS));
    wireGeo.rotateX(Math.PI / 2);
    const dropperGeo = this._trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.72, 4));

    // Streetlamp geometries
    const lampArmGeo = this._trackGeo(new THREE.BoxGeometry(1.75, 0.12, 0.12));
    const lampHousingGeo = this._trackGeo(new THREE.BoxGeometry(0.78, 0.18, 0.38));
    const lampLensGeo = this._trackGeo(new THREE.BoxGeometry(0.64, 0.07, 0.28));
    const lampHaloGeo = this._trackGeo(new THREE.PlaneGeometry(3.2, 3.2));
    const lampConeGeo = this._trackGeo(new THREE.ConeGeometry(2.6, 7.6, 12, 1, true));

    // Signal geometries
    const sigPoleGeo = this._trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 5.4, 8));
    const sigBoxGeo = this._trackGeo(new THREE.BoxGeometry(0.54, 1.48, 0.42));
    const sigHoodGeo = this._trackGeo(new THREE.CylinderGeometry(0.19, 0.19, 0.28, 10, 1, true, 0, Math.PI));
    sigHoodGeo.rotateZ(Math.PI / 2);
    sigHoodGeo.rotateY(Math.PI / 2);
    const sigLensGeo = this._trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
    const utilBoxGeo = this._trackGeo(new THREE.BoxGeometry(0.85, 1.45, 0.65));

    // Tree geometries
    const trunkGeo = this._trackGeo(new THREE.CylinderGeometry(0.24, 0.36, 4.4, 7));
    const canopyLgGeo = this._trackGeo(new THREE.DodecahedronGeometry(2.15, 1));
    const canopyMdGeo = this._trackGeo(new THREE.DodecahedronGeometry(1.55, 1));
    const bushGeo = this._trackGeo(new THREE.DodecahedronGeometry(1.05, 1));

    // Bridge & Tunnel geometries (subdivided along Z for smooth bending)
    const bridgeDeckGeo = this._trackGeo(new THREE.BoxGeometry(19.5, 1.35, 11.2, 1, 1, 6));
    const bridgeGirderGeo = this._trackGeo(new THREE.BoxGeometry(18.6, 2.2, 0.42));
    const bridgePillarGeo = this._trackGeo(new THREE.BoxGeometry(1.65, 12.2, 10.6, 1, 1, 5));
    const bridgeRailGeo = this._trackGeo(new THREE.BoxGeometry(19.5, 1.1, 0.2));
    const bridgeHazardGeo = this._trackGeo(new THREE.BoxGeometry(15.2, 0.42, 0.12));

    const tunnelLen = SEGMENT_LENGTH * 0.78;
    const tunnelRoofGeo = this._trackGeo(new THREE.BoxGeometry(17.4, 1.9, tunnelLen, 1, 1, 14));
    const tunnelWallGeo = this._trackGeo(new THREE.BoxGeometry(1.4, 11.6, tunnelLen, 1, 1, 14));
    const tunnelRibWallGeo = this._trackGeo(new THREE.BoxGeometry(0.45, 10.8, 0.65));
    const tunnelRibRoofGeo = this._trackGeo(new THREE.BoxGeometry(15.6, 0.55, 0.65));
    const tunnelPortalTopGeo = this._trackGeo(new THREE.BoxGeometry(18.4, 2.4, 1.2));
    const tunnelLampFixtureGeo = this._trackGeo(new THREE.BoxGeometry(4.8, 0.18, 0.42));
    const tunnelLampGlowGeo = this._trackGeo(new THREE.PlaneGeometry(6.8, 2.8));

    // Rooftop detail & building geometries (subdivided along Z so wide facades curve cleanly!)
    const hvacUnitGeo = this._trackGeo(new THREE.BoxGeometry(2.4, 1.2, 2.0));
    const spireGeo = this._trackGeo(new THREE.CylinderGeometry(0.06, 0.14, 4.6, 6));
    const beaconGeo = this._trackGeo(new THREE.SphereGeometry(0.18, 8, 6));
    const unitBoxGeo = this._trackGeo(new THREE.BoxGeometry(1, 1, 1, 1, 1, 6));

    for (let i = 0; i < SEGMENT_COUNT; i++) {
      const seg = new THREE.Group();
      seg.position.z = 18 - i * SEGMENT_LENGTH;

      // 1. Studio Hand-Painted 3-Lane Track Bed + Outer Warm Gravel Shoulders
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

      // 2. Sidewalks, Platform Curbs & Studio Graffiti Brick Retaining Walls
      for (const side of [-1, 1]) {
        const sidewalk = new THREE.Mesh(sidewalkGeo, sideGroundMat);
        sidewalk.position.set(side * 20.6, -0.1, 0);
        sidewalk.receiveShadow = true;
        seg.add(sidewalk);

        const curb = new THREE.Mesh(curbGeo, curbMat);
        curb.position.set(side * 6.95, 0.24, 0);
        curb.receiveShadow = true;
        seg.add(curb);

        const safetyStrip = new THREE.Mesh(curbStripGeo, curbSafetyMat);
        safetyStrip.position.set(side * 6.58, 0.53, 0);
        seg.add(safetyStrip);

        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.set(side * 7.68, 1.8, 0);
        wall.receiveShadow = true;
        wall.castShadow = true;
        seg.add(wall);

        const wallCap = new THREE.Mesh(wallCapGeo, concreteCapMat);
        wallCap.position.set(side * 7.68, 3.68, 0);
        wallCap.receiveShadow = true;
        seg.add(wallCap);

        for (const pz of [-12, 0, 12]) {
          const pilaster = new THREE.Mesh(pilasterGeo, concreteCapMat);
          pilaster.position.set(side * 7.62, 1.85, pz);
          pilaster.castShadow = true;
          pilaster.receiveShadow = true;
          seg.add(pilaster);
        }
      }

      // 3. Gleaming 3D Steel Rails aligned right over the studio track rails (±0.82m)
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

      // 4. Steel Truss Overhead Catenary Gantry + Outer Feeder Cables + Streetlamps
      const archZ = 0;
      for (const side of [-1, 1]) {
        const mx = side * 7.25;
        const fFront = new THREE.Mesh(mastFlangeGeo, steelDarkMat);
        fFront.position.set(mx, 5.5, archZ + 0.18);
        fFront.castShadow = true;
        const fBack = new THREE.Mesh(mastFlangeGeo, steelDarkMat);
        fBack.position.set(mx, 5.5, archZ - 0.18);
        const web = new THREE.Mesh(mastWebGeo, steelGalvMat);
        web.position.set(mx, 5.5, archZ);
        const foot = new THREE.Mesh(mastFootGeo, concreteCapMat);
        foot.position.set(mx, 0.25, archZ);
        seg.add(fFront, fBack, web, foot);

        const brace = new THREE.Mesh(kneeBraceGeo, steelGalvMat);
        brace.position.set(side * 6.45, 9.35, archZ);
        brace.rotation.z = side * 0.72;
        seg.add(brace);

        const arm = new THREE.Mesh(lampArmGeo, steelGalvMat);
        arm.position.set(side * 6.32, 7.65, archZ + 0.45);
        arm.rotation.z = -side * 0.12;
        seg.add(arm);

        const housing = new THREE.Mesh(lampHousingGeo, steelDarkMat);
        housing.position.set(side * 5.55, 7.75, archZ + 0.45);
        seg.add(housing);

        const lens = new THREE.Mesh(lampLensGeo, lampMat);
        lens.position.set(side * 5.55, 7.64, archZ + 0.45);
        seg.add(lens);

        // Curved camera-facing lamp halo + light pool cone
        if (this.textures.glowSprite) {
          const halo = new THREE.Mesh(lampHaloGeo, lampHaloMat);
          halo.position.set(side * 5.55, 7.55, archZ + 0.65);
          seg.add(halo);
        }
        const cone = new THREE.Mesh(lampConeGeo, lampConeMat);
        cone.position.set(side * 5.2, 3.85, archZ + 0.45);
        seg.add(cone);
      }

      const topChord = new THREE.Mesh(trussChordGeo, steelDarkMat);
      topChord.position.set(0, 10.95, archZ);
      const botChord = new THREE.Mesh(trussChordGeo, steelDarkMat);
      botChord.position.set(0, 10.15, archZ);
      seg.add(topChord, botChord);

      for (let tx = -6.2; tx <= 6.2; tx += 1.55) {
        const strut = new THREE.Mesh(trussStrutGeo, steelGalvMat);
        strut.position.set(tx, 10.55, archZ);
        strut.rotation.z = (Math.round(tx) % 2 === 0 ? 1 : -1) * 0.62;
        seg.add(strut);
      }

      // Outer feeder/contact cables (clear camera sightlines during roof surfing & jumps)
      for (const wx of [-5.85, -4.75, 4.75, 5.85]) {
        const ins = new THREE.Mesh(insulatorGeo, insulatorMat);
        ins.position.set(wx, 9.88, archZ);
        seg.add(ins);

        const contactWire = new THREE.Mesh(wireGeo, wireMat);
        contactWire.position.set(wx, 9.0, 0);
        seg.add(contactWire);

        const messengerWire = new THREE.Mesh(wireGeo, wireMat);
        messengerWire.position.set(wx, 9.68, 0);
        seg.add(messengerWire);

        for (const dz of [-12, 0, 12]) {
          const drop = new THREE.Mesh(dropperGeo, wireMat);
          drop.position.set(wx, 9.34, dz);
          seg.add(drop);
        }
      }

      // 5. Trackside Signals & Electrical Cabinets
      if (i % 2 === 0) {
        const sigSide = i % 4 === 0 ? 1 : -1;
        const sigZ = -SEGMENT_LENGTH * 0.34;
        const sigPole = new THREE.Mesh(sigPoleGeo, steelGalvMat);
        sigPole.position.set(sigSide * 6.3, 2.7, sigZ);
        seg.add(sigPole);

        const sigBox = new THREE.Mesh(sigBoxGeo, steelDarkMat);
        sigBox.position.set(sigSide * 6.3, 4.75, sigZ);
        seg.add(sigBox);

        const gLight = new THREE.Mesh(sigLensGeo, signalGreenMat);
        gLight.position.set(sigSide * 6.3, 5.08, sigZ + 0.21);
        const rLight = new THREE.Mesh(sigLensGeo, signalRedMat);
        rLight.position.set(sigSide * 6.3, 4.42, sigZ + 0.21);
        seg.add(gLight, rLight);

        const hoodG = new THREE.Mesh(sigHoodGeo, steelDarkMat);
        hoodG.position.set(sigSide * 6.3, 5.14, sigZ + 0.32);
        const hoodR = new THREE.Mesh(sigHoodGeo, steelDarkMat);
        hoodR.position.set(sigSide * 6.3, 4.48, sigZ + 0.32);
        seg.add(hoodG, hoodR);

        const utilBox = new THREE.Mesh(utilBoxGeo, steelGalvMat);
        utilBox.position.set(-sigSide * 6.65, 1.25, sigZ + 4);
        utilBox.castShadow = true;
        seg.add(utilBox);
      }

      // 6. Overpass Bridge (Segment 3) & Illuminated Subway Tunnel (Segment 7)
      if (i === 3) {
        const bridge = new THREE.Group();
        const deck = new THREE.Mesh(bridgeDeckGeo, tunnelMat);
        deck.position.set(0, 12.6, 0);
        deck.castShadow = true;
        deck.receiveShadow = true;
        bridge.add(deck);

        for (const gz of [-5.2, 5.2]) {
          const girder = new THREE.Mesh(bridgeGirderGeo, bridgeGirderMat);
          girder.position.set(0, 11.4, gz);
          girder.castShadow = true;
          bridge.add(girder);

          const rail = new THREE.Mesh(bridgeRailGeo, steelGalvMat);
          rail.position.set(0, 13.75, gz);
          bridge.add(rail);
        }
        const hazard = new THREE.Mesh(bridgeHazardGeo, hazardStripeMat);
        hazard.position.set(0, 10.55, 5.48);
        bridge.add(hazard);

        for (const side of [-1, 1]) {
          const pillar = new THREE.Mesh(bridgePillarGeo, tunnelMat);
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
          tunnel.add(fixture);

          const glow = new THREE.Mesh(tunnelLampGlowGeo, tunnelGlowMat);
          glow.rotation.x = Math.PI / 2;
          glow.position.set(0, 9.88, tz);
          tunnel.add(glow);
        }
        seg.add(tunnel);
      }

      // 7. Vibrant Urban Trees & Bushes Peeking Over Graffiti Walls
      if (i !== 7) {
        for (const side of [-1, 1]) {
          const treeCount = (i + (side > 0 ? 1 : 0)) % 2 === 0 ? 2 : 1;
          for (let t = 0; t < treeCount; t++) {
            const tz = t === 0 ? -10 + ((i * 5) % 7) : 11 - ((i * 3) % 6);
            const tx = side * (9.2 + ((i + t) % 3) * 0.55);
            const treeGroup = new THREE.Group();
            treeGroup.position.set(tx, 0, tz);

            const trunk = new THREE.Mesh(trunkGeo, barkMat);
            trunk.position.y = 2.2;
            trunk.castShadow = true;
            treeGroup.add(trunk);

            const fMat1 = foliageMats[(i + t + (side > 0 ? 1 : 0)) % foliageMats.length];
            const fMat2 = foliageMats[(i + t + 2) % foliageMats.length];

            const crown1 = new THREE.Mesh(canopyLgGeo, fMat1);
            crown1.position.set(0, 5.1, 0);
            crown1.scale.set(1.05, 0.85, 1.05);
            crown1.castShadow = true;
            treeGroup.add(crown1);

            const crown2 = new THREE.Mesh(canopyMdGeo, fMat2);
            crown2.position.set(-side * 1.15, 4.65, 0.85);
            crown2.scale.set(0.95, 0.8, 0.95);
            treeGroup.add(crown2);

            const crown3 = new THREE.Mesh(canopyMdGeo, fMat1);
            crown3.position.set(side * 0.7, 5.95, -0.7);
            crown3.scale.set(0.85, 0.78, 0.85);
            treeGroup.add(crown3);

            seg.add(treeGroup);
          }

          const bush = new THREE.Mesh(bushGeo, foliageMats[(i + 3) % foliageMats.length]);
          bush.position.set(side * 8.45, 3.85, side > 0 ? 3.5 : -4.5);
          bush.scale.set(1.1, 0.75, 1.45);
          seg.add(bush);
        }
      }

      // 8. Studio-Art Stylized Multi-Story Cityscape Buildings
      for (const side of [-1, 1]) {
        for (let b = 0; b < 2; b++) {
          const bW = 7.6 + ((i * 3 + b * 5) % 4);
          const bH = 14 + ((i * 7 + b * 11 + (side > 0 ? 5 : 0)) % 18);
          const bD = 12.6 + ((i * 5 + b * 3) % 4);
          const matIdx = (i + b * 2 + (side > 0 ? 1 : 0)) % buildingMaterials.length;
          const bMat = buildingMaterials[matIdx];

          const bx = side * (13.2 + bW * 0.48);
          const bz = b === 0 ? -9.2 : 9.2;

          const bMesh = new THREE.Mesh(unitBoxGeo, bMat);
          bMesh.scale.set(bW, bH, bD);
          bMesh.position.set(bx, bH * 0.5, bz);
          bMesh.receiveShadow = true;
          seg.add(bMesh);

          const parapet = new THREE.Mesh(unitBoxGeo, roofParapetMat);
          parapet.scale.set(bW + 0.55, 0.75, bD + 0.55);
          parapet.position.set(bx, bH + 0.35, bz);
          seg.add(parapet);

          const hvac = new THREE.Mesh(hvacUnitGeo, hvacMat);
          hvac.position.set(bx - side * (bW * 0.16), bH + 1.25, bz + (b === 0 ? 1.5 : -1.5));
          seg.add(hvac);

          if (bH >= 25) {
            const spire = new THREE.Mesh(spireGeo, steelGalvMat);
            spire.position.set(bx, bH + 2.9, bz);
            seg.add(spire);

            const beacon = new THREE.Mesh(beaconGeo, beaconMat);
            beacon.position.set(bx, bH + 5.3, bz);
            seg.add(beacon);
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

  /**
   * Cycles immediately to the next time-of-day phase (DAY -> SUNSET -> NIGHT -> DAY)
   * when the player clicks the time badge or presses T.
   */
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

    // Update global Subway Surfers Curved-World horizon & S-bend uniforms
    updateCurvedWorld(distance, isPlaying, this._elapsed, isJetpack);

    // Scroll track segments seamlessly
    if (speed > 0) {
      for (const seg of this.segments) {
        seg.position.z += speed * dt;
        if (seg.position.z > 32) {
          seg.position.z -= SEGMENT_COUNT * SEGMENT_LENGTH;
        }
      }
    }

    // Dynamic Day -> Sunset -> Night -> Day cycle (holds crisp sunny Day on menu)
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
    this.sunLight.intensity = THREE.MathUtils.lerp(pA.sunIntensity, pB.sunIntensity, blend) * 1.18;

    this._c1.setHex(pA.hemiSky);
    this._c2.setHex(pB.hemiSky);
    this.hemiLight.color.copy(this._c1).lerp(this._c2, blend);

    this._c1.setHex(pA.hemiGround);
    this._c2.setHex(pB.hemiGround);
    this.hemiLight.groundColor.copy(this._c1).lerp(this._c2, blend);
    this.hemiLight.intensity = THREE.MathUtils.lerp(pA.hemiIntensity, pB.hemiIntensity, blend) * 1.05;

    this.nightFactor = THREE.MathUtils.lerp(pA.nightFactor, pB.nightFactor, blend);
    if (this.nightFactor < 0.22) this.currentPhaseName = 'DAY';
    else if (this.nightFactor < 0.72) this.currentPhaseName = 'SUNSET';
    else this.currentPhaseName = 'NIGHT';

    const sunsetPeak = Math.sin(this.nightFactor * Math.PI);
    this.scene.fog.density = 0.0049 + sunsetPeak * 0.0014 + this.nightFactor * 0.0009;
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.78, 0.3, this.nightFactor);
    this.renderer.toneMappingExposure = 1.12 + sunsetPeak * 0.05 - this.nightFactor * 0.06;

    this.rimLight.color.setHex(sunsetPeak > 0.4 ? 0xffa866 : this.nightFactor > 0.65 ? 0x72a8ff : 0xa8dbff);
    this.rimLight.intensity = 0.36 + sunsetPeak * 0.22 + this.nightFactor * 0.16;

    const sunElev = THREE.MathUtils.lerp(0.56, -0.14, this.nightFactor);
    const sunAzim = THREE.MathUtils.lerp(0.32, 0.14, this.nightFactor);
    this._sunDir.set(sunAzim, sunElev, -0.88).normalize();

    const lightHeight = this.nightFactor > 0.72 ? 32 : THREE.MathUtils.lerp(38, 17, sunsetPeak);
    const lightX = (this.nightFactor > 0.72 ? -18 : 22) + playerPos.x * 0.45;
    this.sunLight.position.set(lightX, lightHeight, 16);
    this.sunLight.target.position.set(playerPos.x * 0.45, 0, -12);
    this.sunLight.target.updateMatrixWorld();

    const u = this.skyMat.uniforms;
    u.uTime.value = this._elapsed;
    u.uNightFactor.value = this.nightFactor;
    u.uTopColor.value.copy(this.scene.background).multiplyScalar(0.78);
    u.uMidColor.value.copy(this.scene.background).lerp(this.scene.fog.color, 0.45);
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
    for (let i = 0; i < this.lampHaloMaterials.length; i++) {
      const hm = this.lampHaloMaterials[i];
      hm.opacity = i === 0
        ? 0.06 + this.nightFactor * 0.58
        : 0.015 + this.nightFactor * 0.14;
    }
    for (const m of this.windowMaterials) {
      m.emissiveIntensity = 0.04 + this.nightFactor * 0.92;
    }

    const pulse = Math.sin(this._elapsed * 4.5) > 0.15 ? 1 : 0.2;
    for (const bm of this.beaconMaterials) {
      bm.color.setRGB(pulse, 0.12 * pulse, 0.08 * pulse);
    }

    // Camera Follow + Dynamic FOV + Framerate-Independent Shake
    const targetCamX = playerPos.x * 0.68;
    const targetCamY = isJetpack ? playerPos.y + 4.2 : Math.max(5.3, playerPos.y + 5.0);
    const targetCamZ = isJetpack ? 11.4 : 9.1;

    if (!isPlaying) {
      // Heroic Subway Surfers showcase angle framing the rigged GLB runner & guard
      const sway = Math.sin(this._elapsed * 0.8) * 0.75;
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, sway + 1.35, Math.min(1, dt * 3));
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 3.65, Math.min(1, dt * 3));
      this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, 6.8, Math.min(1, dt * 3));
      this.camera.lookAt(0, 2.1, -2.5);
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
