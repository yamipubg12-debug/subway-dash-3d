import * as THREE from 'three';

const IS_MOBILE =
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') || (navigator.maxTouchPoints || 0) > 1);

const TEX_ANISOTROPY = IS_MOBILE ? 1 : 4;

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finalizeCanvasTex(canvas, repeatX = 1, repeatY = 1, isSRGB = true, clamp = false) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = TEX_ANISOTROPY;
  return tex;
}

function loadStudioTexture(loader, path, { repeatX = 1, repeatY = 1, clamp = false, isSRGB = true } = {}) {
  const tex = loader.load(path);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = TEX_ANISOTROPY;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * Converts a grayscale heightmap canvas into a seamless tangent-space RGB normal map
 * using a wrapping 3x3 Sobel filter so sunlight catches brick, facade, wood, and gravel depth.
 */
function buildNormalMapFromHeight(heightCanvas, strength = 2.2, repeatX = 1, repeatY = 1) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const { canvas: outCanvas, ctx: outCtx } = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return finalizeCanvasTex(outCanvas, repeatX, repeatY, false);
}

function drawGrimeGradient(ctx, w, h, fromY, toY, maxAlpha = 0.25, color = '18,16,14') {
  const grad = ctx.createLinearGradient(0, fromY, 0, toY);
  grad.addColorStop(0, `rgba(${color},0)`);
  grad.addColorStop(1, `rgba(${color},${maxAlpha})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, Math.min(fromY, toY), w, Math.abs(toY - fromY));
}

function drawStar(ctx, cx, cy, spikes, outerR, innerR) {
  let rot = -Math.PI / 2;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  ctx.closePath();
}

/**
 * Builds the studio-art & PBR Texture Library (all textures <= 1024x1024,
 * mobile anisotropy optimized, with procedural Sobel normal maps and roughness maps).
 */
export function createTextureLibrary(loadingManager = undefined) {
  const loader = new THREE.TextureLoader(loadingManager);
  const lib = {};
  const rand = mulberry32(42077);

  // =========================================================================
  // 1. STUDIO TRACK LANE + PROCEDURAL BALLAST NORMAL/ROUGHNESS MAPS (512x512)
  // =========================================================================
  lib.trackLane = loadStudioTexture(loader, './textures/track_lane.jpg', {
    repeatX: 1,
    repeatY: 11,
  });

  {
    const W = 512;
    const H = 512;
    const diff = makeCanvas(W, H);
    const height = makeCanvas(W, H);
    const rough = makeCanvas(W, H);
    const ctx = diff.ctx;
    const hctx = height.ctx;
    const rctx = rough.ctx;

    ctx.fillStyle = '#cf9e64';
    ctx.fillRect(0, 0, W, H);
    hctx.fillStyle = '#606060';
    hctx.fillRect(0, 0, W, H);
    rctx.fillStyle = '#ececec'; // ~0.92 matte gravel roughness
    rctx.fillRect(0, 0, W, H);

    for (let i = 0; i < 3400; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const sw = 4 + rand() * 10;
      const sh = 3 + rand() * 8;
      const shade = rand();
      ctx.fillStyle = shade < 0.28 ? '#b3814c' : shade < 0.7 ? '#dfba84' : '#f0d7ae';
      ctx.fillRect(x, y, sw, sh);
      ctx.strokeStyle = 'rgba(92,58,28,0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, sw, sh);

      const hv = 115 + Math.floor(rand() * 115);
      hctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hctx.fillRect(x, y, sw, sh);

      const rv = 225 + Math.floor(rand() * 24);
      rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rctx.fillRect(x, y, sw, sh);
    }

    lib.ballastShoulder = finalizeCanvasTex(diff.canvas, 1, 10, true);
    lib.ballastNormal = buildNormalMapFromHeight(height.canvas, 2.4, 1, 10);
    lib.ballastRoughness = finalizeCanvasTex(rough.canvas, 1, 10, false);
    lib.trackNormal = buildNormalMapFromHeight(height.canvas, 1.8, 1, 11);
    lib.trackRoughness = finalizeCanvasTex(rough.canvas, 1, 11, false);
  }

  // =========================================================================
  // 1B. INSTANCED 3D WOODEN SLEEPER TEXTURES (512x256 diffuse + normal + rough)
  // =========================================================================
  {
    const W = 512;
    const H = 256;
    const diff = makeCanvas(W, H);
    const height = makeCanvas(W, H);
    const rough = makeCanvas(W, H);
    const ctx = diff.ctx;
    const hctx = height.ctx;
    const rctx = rough.ctx;

    ctx.fillStyle = '#735138';
    ctx.fillRect(0, 0, W, H);
    hctx.fillStyle = '#909090';
    hctx.fillRect(0, 0, W, H);
    rctx.fillStyle = '#e8e8e8'; // ~0.91 matte timber
    rctx.fillRect(0, 0, W, H);

    // Stylized hand-painted wood planks & grain streaks
    for (let i = 0; i < 160; i++) {
      const gy = rand() * H;
      const gh = 2 + rand() * 8;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(54,34,20,0.34)' : 'rgba(155,118,86,0.22)';
      ctx.fillRect(0, gy, W, gh);
      const hv = rand() > 0.5 ? 165 : 105;
      hctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hctx.fillRect(0, gy, W, gh);
    }
    // Beveled edges
    ctx.fillStyle = 'rgba(255,232,205,0.16)';
    ctx.fillRect(0, 0, W, 14);
    ctx.fillStyle = 'rgba(30,18,10,0.36)';
    ctx.fillRect(0, H - 18, W, 18);

    lib.sleeper = finalizeCanvasTex(diff.canvas, 1, 1, true);
    lib.sleeperNormal = buildNormalMapFromHeight(height.canvas, 2.2, 1, 1);
    lib.sleeperRoughness = finalizeCanvasTex(rough.canvas, 1, 1, false);
  }

  lib.track3Lane = loadStudioTexture(loader, './textures/track_3lane_user.jpg', {
    repeatX: 1,
    repeatY: 3.5,
  });

  // =========================================================================
  // 2. STUDIO HAND-PAINTED GRAFFITI SUBWAY TRAINS (5 Vibrant Liveries)
  // =========================================================================
  lib.trainSides = [
    loadStudioTexture(loader, './textures/train_side_teal.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_blue.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_red.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_green.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_orange.jpg', { clamp: true }),
  ];

  lib.trainFronts = [
    loadStudioTexture(loader, './textures/train_front_teal.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_blue.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_red.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_green.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_red.jpg', { clamp: true }),
  ];

  {
    const W = 512;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    const winBoxes = [
      [18, 44, 24, 84],
      [64, 46, 20, 80], [92, 46, 20, 80],
      [130, 44, 40, 82], [176, 44, 40, 82],
      [232, 46, 20, 80], [260, 46, 20, 80],
      [298, 44, 40, 82], [344, 44, 40, 82],
      [402, 46, 20, 80], [430, 46, 20, 80],
      [472, 44, 24, 84],
    ];
    for (const [x, y, w, h] of winBoxes) {
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#fff4cc');
      g.addColorStop(0.55, '#ffd77a');
      g.addColorStop(1, '#d18e34');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    }
    lib.trainSideEmissive = finalizeCanvasTex(canvas, 1, 1, true);
  }

  {
    const W = 256;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffbe2e';
    ctx.fillRect(72, 16, 112, 26);
    for (const cx of [54, 202]) {
      const g = ctx.createRadialGradient(cx, 194, 4, cx, 194, 26);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.5, '#ffea94');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 194, 26, 0, Math.PI * 2);
      ctx.fill();
    }
    lib.trainFrontEmissive = finalizeCanvasTex(canvas, 1, 1, true);
  }

  // =========================================================================
  // 3. STYLIZED TRAIN ROOF (512x1024 <= 1024px)
  // =========================================================================
  {
    const W = 512;
    const H = 1024;
    const diff = makeCanvas(W, H);
    const height = makeCanvas(W, H);
    const ctx = diff.ctx;
    const hctx = height.ctx;

    ctx.fillStyle = '#d8e3ef';
    ctx.fillRect(0, 0, W, H);
    hctx.fillStyle = '#888888';
    hctx.fillRect(0, 0, W, H);

    for (let x = 28; x < W - 28; x += 26) {
      ctx.fillStyle = '#eef4fa';
      ctx.fillRect(x, 0, 10, H);
      ctx.fillStyle = '#a3b5c8';
      ctx.fillRect(x + 10, 0, 7, H);
      hctx.fillStyle = '#d8d8d8';
      hctx.fillRect(x, 0, 10, H);
      hctx.fillStyle = '#484848';
      hctx.fillRect(x + 10, 0, 7, H);
    }

    ctx.fillStyle = '#627386';
    ctx.fillRect(156, 0, 200, H);
    ctx.fillStyle = '#334155';
    ctx.fillRect(150, 0, 6, H);
    ctx.fillRect(356, 0, 6, H);
    for (let y = 16; y < H; y += 24) {
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(172, y, 168, 6);
    }

    ctx.fillStyle = '#ffd43b';
    ctx.fillRect(14, 0, 16, H);
    ctx.fillRect(W - 30, 0, 16, H);

    for (let y = 128; y < H; y += 128) {
      ctx.fillStyle = 'rgba(30,41,59,0.42)';
      ctx.fillRect(0, y, W, 4);
      hctx.fillStyle = '#383838';
      hctx.fillRect(0, y, W, 4);
    }

    lib.trainRoof = finalizeCanvasTex(diff.canvas, 1, 1, true);
    lib.trainRoofNormal = buildNormalMapFromHeight(height.canvas, 1.8, 1, 1);
  }

  // =========================================================================
  // 4. CLIMBABLE YELLOW/ORANGE CHEVRON RAMP
  // =========================================================================
  {
    const W = 512;
    const H = 512;
    const diff = makeCanvas(W, H);
    const height = makeCanvas(W, H);
    const ctx = diff.ctx;
    const hctx = height.ctx;

    ctx.fillStyle = '#3e5064';
    ctx.fillRect(0, 0, W, H);
    hctx.fillStyle = '#787878';
    hctx.fillRect(0, 0, W, H);

    for (let y = 12; y < H; y += 24) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(48, y, W - 96, 8);
      hctx.fillStyle = '#d4d4d4';
      hctx.fillRect(48, y, W - 96, 8);
    }

    ctx.fillStyle = '#ff7a18';
    ctx.fillRect(0, 0, 46, H);
    ctx.fillRect(W - 46, 0, 46, H);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(46, 0, 7, H);
    ctx.fillRect(W - 53, 0, 7, H);

    for (let y = 126; y <= 466; y += 140) {
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 48;
      ctx.beginPath();
      ctx.moveTo(96, y);
      ctx.lineTo(256, y - 78);
      ctx.lineTo(416, y);
      ctx.stroke();

      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.moveTo(96, y);
      ctx.lineTo(256, y - 78);
      ctx.lineTo(416, y);
      ctx.stroke();
    }

    lib.ramp = finalizeCanvasTex(diff.canvas, 1, 1, true);
    lib.rampNormal = buildNormalMapFromHeight(height.canvas, 2.0, 1, 1);
  }

  // =========================================================================
  // 5. CRISP STYLIZED SUBWAY BARRIERS
  // =========================================================================
  {
    const W = 512;
    const H = 256;
    const makeBarrier = (bg, stripe, accent) => {
      const { canvas, ctx } = makeCanvas(W, H);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = stripe;
      for (let x = -256; x < 768; x += 96) {
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.lineTo(x + 50, H);
        ctx.lineTo(x + 178, 0);
        ctx.lineTo(x + 128, 0);
        ctx.fill();
      }
      const gloss = ctx.createLinearGradient(0, 0, 0, H * 0.4);
      gloss.addColorStop(0, 'rgba(255,255,255,0.28)');
      gloss.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gloss;
      ctx.fillRect(10, 10, W - 20, H * 0.4);

      ctx.strokeStyle = accent;
      ctx.lineWidth = 18;
      ctx.strokeRect(0, 0, W, H);

      ctx.fillStyle = '#cbd5e1';
      for (const bx of [28, W - 28]) {
        for (const by of [36, H - 36]) {
          ctx.beginPath();
          ctx.arc(bx, by, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
      return finalizeCanvasTex(canvas, 1, 1, true);
    };

    lib.barrierRed = makeBarrier('#ffffff', '#ef3333', '#1e293b');
    lib.barrierYellow = makeBarrier('#ffd43b', '#1e293b', '#1e293b');
  }

  // =========================================================================
  // 6. GRAFFITI BRICK RETAINING WALL + PROCEDURAL BRICK NORMAL & ROUGHNESS MAPS
  // =========================================================================
  lib.wall = loadStudioTexture(loader, './textures/brick_graffiti.jpg', {
    repeatX: 2,
    repeatY: 1,
  });

  {
    const W = 512;
    const H = 256;
    const height = makeCanvas(W, H);
    const rough = makeCanvas(W, H);
    const hctx = height.ctx;
    const rctx = rough.ctx;

    // Deep recessed mortar + matte 0.95 roughness
    hctx.fillStyle = '#303030';
    hctx.fillRect(0, 0, W, H);
    rctx.fillStyle = '#f2f2f2';
    rctx.fillRect(0, 0, W, H);

    // Top coping stone cap
    hctx.fillStyle = '#dcdcdc';
    hctx.fillRect(0, 0, W, 28);
    hctx.fillStyle = '#3a3a3a';
    hctx.fillRect(0, 28, W, 4);

    // Staggered brick relief
    const rows = 10;
    const bh = (H - 32) / rows;
    const bw = 48;
    for (let r = 0; r < rows; r++) {
      const y = 32 + r * bh;
      const off = (r % 2) * (bw * 0.5);
      for (let x = -bw; x < W + bw; x += bw) {
        const hv = 165 + Math.floor(rand() * 55);
        hctx.fillStyle = `rgb(${hv},${hv},${hv})`;
        hctx.fillRect(x + off + 3, y + 2.5, bw - 6, bh - 5);
        const rv = 224 + Math.floor(rand() * 22); // 0.88–0.96 matte brick
        rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rctx.fillRect(x + off + 3, y + 2.5, bw - 6, bh - 5);
      }
    }

    lib.wallNormal = buildNormalMapFromHeight(height.canvas, 2.5, 2, 1);
    lib.wallRoughness = finalizeCanvasTex(rough.canvas, 2, 1, false);
  }

  // =========================================================================
  // 7. USER'S NANO BANANA CITY FACADES + PROCEDURAL FACADE NORMAL & ROUGHNESS
  // =========================================================================
  const facadeWarm = loadStudioTexture(loader, './textures/facade_user_warm.jpg', { repeatX: 1, repeatY: 1 });
  const facadeTeal = loadStudioTexture(loader, './textures/facade_user_teal.jpg', { repeatX: 1, repeatY: 1 });
  const facadeGold = loadStudioTexture(loader, './textures/facade_user_gold.jpg', { repeatX: 1, repeatY: 1 });
  const facadeBlue = loadStudioTexture(loader, './textures/city_facade_2.jpg', { repeatX: 1, repeatY: 1 });

  // Procedural 256x512 facade relief (stone cornices, quoins, recessed window panes)
  {
    const W = 256;
    const H = 512;
    const height = makeCanvas(W, H);
    const rough = makeCanvas(W, H);
    const hctx = height.ctx;
    const rctx = rough.ctx;

    hctx.fillStyle = '#a8a8a8';
    hctx.fillRect(0, 0, W, H);
    rctx.fillStyle = '#eaeaea'; // Matte stucco/brick (~0.92)
    rctx.fillRect(0, 0, W, H);

    // Subtle masonry micro-grain
    for (let i = 0; i < 1200; i++) {
      const hv = 152 + Math.floor(rand() * 34);
      hctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hctx.fillRect(rand() * W, rand() * H, 6 + rand() * 14, 3 + rand() * 6);
    }

    const cols = 3;
    const rows = 5;
    const cw = W / cols;
    const ch = H / rows;
    for (let row = 0; row < rows; row++) {
      const y = row * ch;
      // Raised stone cornice belt between stories
      hctx.fillStyle = '#ececec';
      hctx.fillRect(0, y, W, 11);
      hctx.fillStyle = '#585858';
      hctx.fillRect(0, y + 11, W, 4);

      for (let col = 0; col < cols; col++) {
        const x = col * cw;
        // Raised window frame + sill
        hctx.fillStyle = '#d8d8d8';
        hctx.fillRect(x + 12, y + 19, cw - 24, ch - 34);
        // Recessed window glass pane (smoother roughness to catch sunlight!)
        hctx.fillStyle = '#484848';
        hctx.fillRect(x + 18, y + 25, cw - 36, ch - 46);
        rctx.fillStyle = '#686868'; // Semi-gloss window reflection
        rctx.fillRect(x + 18, y + 25, cw - 36, ch - 46);
      }
    }

    lib.facadeNormal = buildNormalMapFromHeight(height.canvas, 2.0, 1, 1);
    lib.facadeRoughness = finalizeCanvasTex(rough.canvas, 1, 1, false);
  }

  const makeFacadeEmissive = (seedOffset) => {
    const r = mulberry32(9900 + seedOffset);
    const { canvas, ctx } = makeCanvas(256, 512);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 256, 512);
    const cols = 3;
    const rows = 5;
    const cw = 256 / cols;
    const ch = 512 / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (r() < 0.64) {
          const warm = r() < 0.82;
          ctx.fillStyle = warm ? '#ffd875' : '#a8deff';
          ctx.fillRect(col * cw + 18, row * ch + 22, cw - 36, ch - 44);
        }
      }
    }
    return finalizeCanvasTex(canvas, 1, 1, true);
  };

  lib.buildingVariants = [
    { map: facadeWarm, tint: 0xffffff, emissiveMap: makeFacadeEmissive(1) },
    { map: facadeTeal, tint: 0xffffff, emissiveMap: makeFacadeEmissive(2) },
    { map: facadeGold, tint: 0xfff0d4, emissiveMap: makeFacadeEmissive(3) },
    { map: facadeBlue, tint: 0xffffff, emissiveMap: makeFacadeEmissive(4) },
  ];
  lib.building = facadeWarm;

  // =========================================================================
  // 8. STRIPED SHOP AWNINGS & STAR-EMBOSSED GOLD COIN TEXTURES
  // =========================================================================
  const makeAwning = (c1, c2) => {
    const { canvas, ctx } = makeCanvas(256, 128);
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = (x / 32) % 2 === 0 ? c1 : c2;
      ctx.fillRect(x, 0, 32, 128);
    }
    drawGrimeGradient(ctx, 256, 128, 80, 128, 0.22, '20,16,12');
    return finalizeCanvasTex(canvas, 2, 1, true);
  };
  lib.awningRed = makeAwning('#e53e3e', '#fffdf7');
  lib.awningYellow = makeAwning('#f5b820', '#fffdf7');
  lib.awningTeal = makeAwning('#1d9b8c', '#fffdf7');

  {
    const S = 256;
    const { canvas, ctx } = makeCanvas(S, S);
    const g = ctx.createRadialGradient(S * 0.38, S * 0.34, 14, S / 2, S / 2, S * 0.52);
    g.addColorStop(0, '#fff4a3');
    g.addColorStop(0.5, '#ffd428');
    g.addColorStop(1, '#d98a00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);

    ctx.strokeStyle = '#b46900';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, S * 0.42, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#fff5b8';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, S * 0.37, 0, Math.PI * 2);
    ctx.stroke();

    drawStar(ctx, S / 2, S / 2 + 4, 5, S * 0.25, S * 0.115);
    ctx.fillStyle = '#b46900';
    ctx.fill();
    drawStar(ctx, S / 2, S / 2, 5, S * 0.25, S * 0.115);
    ctx.fillStyle = '#fff08a';
    ctx.fill();
    ctx.strokeStyle = '#d98a00';
    ctx.lineWidth = 5;
    ctx.stroke();

    lib.coinFace = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // =========================================================================
  // 9. TUNNEL & SIDEWALK TEXTURES
  // =========================================================================
  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#8b95a2';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 64) {
      ctx.fillStyle = 'rgba(20,30,45,0.25)';
      ctx.fillRect(0, y, W, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(0, y + 4, W, 2);
    }
    for (let x = 0; x < W; x += 128) {
      ctx.fillStyle = 'rgba(20,30,45,0.22)';
      ctx.fillRect(x, 0, 4, H);
    }
    ctx.fillStyle = '#ffd43b';
    ctx.fillRect(0, 412, W, 28);
    ctx.fillStyle = '#1e293b';
    for (let x = -40; x < W + 40; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 440);
      ctx.lineTo(x + 22, 440);
      ctx.lineTo(x + 38, 412);
      ctx.lineTo(x + 16, 412);
      ctx.fill();
    }
    lib.tunnel = finalizeCanvasTex(canvas, 2, 2, true);
  }

  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#c5bcae';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 128) {
      ctx.fillStyle = 'rgba(60,52,44,0.22)';
      ctx.fillRect(0, y, W, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(0, y + 4, W, 2);
    }
    for (let x = 0; x < W; x += 128) {
      ctx.fillStyle = 'rgba(60,52,44,0.18)';
      ctx.fillRect(x, 0, 4, H);
    }
    lib.asphalt = finalizeCanvasTex(canvas, 2, 3, true);
  }

  // =========================================================================
  // 10. PIXAR-STYLE CHARACTER FACE TEXTURES (512x512)
  // =========================================================================
  lib.createRunnerFaceTexture = (skinHex = '#f6c39d') => {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = skinHex;
    ctx.fillRect(0, 0, W, H);

    for (const cx of [174, 338]) {
      const g = ctx.createRadialGradient(cx, 286, 4, cx, 286, 42);
      g.addColorStop(0, 'rgba(240,120,95,0.36)');
      g.addColorStop(1, 'rgba(240,120,95,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 286, 42, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(166,95,58,0.45)';
    for (const [fx, fy] of [[186, 280], [198, 286], [210, 278], [302, 278], [314, 286], [326, 280]]) {
      ctx.beginPath();
      ctx.arc(fx, fy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const ex of [200, 312]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, 240, 32, 36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3b2416';
      ctx.lineWidth = 4;
      ctx.stroke();

      const ig = ctx.createRadialGradient(ex, 244, 4, ex, 244, 22);
      ig.addColorStop(0, '#8c4c20');
      ig.addColorStop(0.65, '#4b250e');
      ig.addColorStop(1, '#261105');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.arc(ex, 244, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f0905';
      ctx.beginPath();
      ctx.arc(ex, 244, 11, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 7, 232, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + 7, 252, 3.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#3b2112';
      ctx.beginPath();
      ctx.roundRect(ex - 34, 186, 68, 15, 7);
      ctx.fill();
    }

    ctx.strokeStyle = '#7c4028';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(256, 304, 42, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();

    return finalizeCanvasTex(canvas, 1, 1, true, true);
  };

  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#f2be92';
    ctx.fillRect(0, 0, W, H);

    for (const cx of [174, 338]) {
      const g = ctx.createRadialGradient(cx, 280, 6, cx, 280, 48);
      g.addColorStop(0, 'rgba(224,90,72,0.42)');
      g.addColorStop(1, 'rgba(224,90,72,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 280, 48, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const [ex, dir] of [[204, -1], [308, 1]]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, 238, 28, 30, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d1a0d';
      ctx.beginPath();
      ctx.arc(ex, 240, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 5, 232, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(ex, 196);
      ctx.rotate(-dir * 0.26);
      ctx.fillStyle = '#331c0f';
      ctx.beginPath();
      ctx.roundRect(-34, -10, 68, 20, 8);
      ctx.fill();
      ctx.restore();
    }

    ctx.fillStyle = '#5c1414';
    ctx.beginPath();
    ctx.ellipse(256, 336, 42, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(224, 318, 64, 12);

    lib.guardFace = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // =========================================================================
  // 11. PROCEDURAL TEXTURED TREE BARK (Diffuse + Sobel Normal + Roughness)
  // =========================================================================
  {
    const W = 256;
    const H = 256;
    const diff = makeCanvas(W, H);
    const height = makeCanvas(W, H);
    const rough = makeCanvas(W, H);
    const ctx = diff.ctx;
    const hctx = height.ctx;
    const rctx = rough.ctx;

    ctx.fillStyle = '#5e3b22';
    ctx.fillRect(0, 0, W, H);
    hctx.fillStyle = '#707070';
    hctx.fillRect(0, 0, W, H);
    rctx.fillStyle = '#ececec'; // ~0.92 matte wood bark
    rctx.fillRect(0, 0, W, H);

    // Stylized vertical bark ridges and warm shadow crevices
    for (let i = 0; i < 140; i++) {
      const bx = rand() * W;
      const bw = 4 + rand() * 12;
      const by = rand() * H;
      const bh = 38 + rand() * 110;
      const isDark = rand() > 0.45;
      ctx.fillStyle = isDark ? 'rgba(42,24,12,0.5)' : 'rgba(136,88,50,0.38)';
      ctx.fillRect(bx, by, bw, bh);
      const hv = isDark ? 65 : 195;
      hctx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hctx.fillRect(bx, by, bw, bh);
    }

    lib.bark = finalizeCanvasTex(diff.canvas, 2, 2, true);
    lib.barkNormal = buildNormalMapFromHeight(height.canvas, 2.4, 2, 2);
    lib.barkRoughness = finalizeCanvasTex(rough.canvas, 2, 2, false);
  }

  // =========================================================================
  // 12. SOFT GLOW, RADIAL BLOB SHADOW & GROUNDED CONTACT-SHADOW AO STRIPS
  // =========================================================================
  {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.28, 'rgba(255,244,210,0.68)');
    g.addColorStop(0.6, 'rgba(255,220,150,0.18)');
    g.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    lib.glowSprite = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    g.addColorStop(0, 'rgba(16,11,7,0.7)');
    g.addColorStop(0.54, 'rgba(16,11,7,0.36)');
    g.addColorStop(1, 'rgba(16,11,7,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    lib.shadowBlob = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // Contact-shadow strip for wall/curb bases (deep dark AO along wall edge fading outward)
  {
    const { canvas, ctx } = makeCanvas(128, 32);
    const g = ctx.createLinearGradient(0, 0, 128, 0);
    g.addColorStop(0, 'rgba(16,10,6,0.68)');
    g.addColorStop(0.32, 'rgba(16,10,6,0.34)');
    g.addColorStop(0.7, 'rgba(16,10,6,0.1)');
    g.addColorStop(1, 'rgba(16,10,6,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 32);
    lib.wallContactAO = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // Grounded contact-shadow AO rectangle under stationary & moving trains
  {
    const { canvas, ctx } = makeCanvas(128, 256);
    const g = ctx.createRadialGradient(64, 128, 16, 64, 128, 64);
    g.addColorStop(0, 'rgba(12,8,5,0.78)');
    g.addColorStop(0.62, 'rgba(12,8,5,0.46)');
    g.addColorStop(1, 'rgba(12,8,5,0)');
    ctx.save();
    ctx.scale(1, 2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.restore();
    lib.trainContactAO = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // Grounded soft oval contact shadow underneath low & high track barriers
  {
    const { canvas, ctx } = makeCanvas(256, 128);
    ctx.save();
    ctx.scale(2, 1);
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    g.addColorStop(0, 'rgba(14,9,6,0.72)');
    g.addColorStop(0.55, 'rgba(14,9,6,0.38)');
    g.addColorStop(1, 'rgba(14,9,6,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.restore();
    lib.barrierContactAO = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  return lib;
}
