import * as THREE from 'three';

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

function finalizeCanvasTex(canvas, repeatX = 1, repeatY = 1, isSRGB = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function loadStudioTexture(loader, path, { repeatX = 1, repeatY = 1, clamp = false, isSRGB = true } = {}) {
  const tex = loader.load(path);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function drawGrimeGradient(ctx, w, h, fromY, toY, maxAlpha = 0.25, color = '18,16,14') {
  const grad = ctx.createLinearGradient(0, fromY, 0, toY);
  grad.addColorStop(0, `rgba(${color},0)`);
  grad.addColorStop(1, `rgba(${color},${maxAlpha})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, Math.min(fromY, toY), w, Math.abs(toY - fromY));
}

/**
 * Builds the studio-art Texture Library combining hand-painted Subway Surfers
 * `.jpg` artwork (trains, ballast track, graffiti brick walls, stylized city facades)
 * with crisp matching PBR detail maps (roofs, ramps, barriers, night emissives, glow sprites).
 */
export function createTextureLibrary(loadingManager = undefined) {
  const loader = new THREE.TextureLoader(loadingManager);
  const lib = {};
  const rand = mulberry32(42077);

  // =========================================================================
  // 1. STUDIO HAND-PAINTED TRACK LANE & BALLAST SHOULDER
  // =========================================================================
  lib.trackLane = loadStudioTexture(loader, './textures/track_lane.jpg', {
    repeatX: 1,
    repeatY: 11,
  });

  // Warm stylized gravel shoulder matching track_lane.jpg ballast stones
  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#c49862';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 4200; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const sw = 4 + rand() * 9;
      const sh = 3 + rand() * 7;
      const shade = rand();
      ctx.fillStyle =
        shade < 0.3
          ? '#a67b4d'
          : shade < 0.72
            ? '#d9b17c'
            : '#ead0a8';
      ctx.fillRect(x, y, sw, sh);
      ctx.strokeStyle = 'rgba(72,46,24,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, sw, sh);
    }
    lib.ballastShoulder = finalizeCanvasTex(canvas, 1, 10, true);
  }

  // =========================================================================
  // 2. STUDIO HAND-PAINTED GRAFFITI SUBWAY TRAINS (4 Vibrant Liveries)
  // =========================================================================
  lib.trainSides = [
    loadStudioTexture(loader, './textures/train_side_blue.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_red.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_green.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_side_orange.jpg', { clamp: true }),
  ];

  lib.trainFronts = [
    loadStudioTexture(loader, './textures/train_front_blue.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_red.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_green.jpg', { clamp: true }),
    loadStudioTexture(loader, './textures/train_front_red.jpg', { clamp: true }),
  ];

  // Window-aligned night emissive map matching train_side_*.jpg window bays
  {
    const W = 512;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    // Warm cabin window glow aligned to the 3 door pairs & 4 wide passenger windows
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

  // Headlight + LED sign night emissive map aligned to train_front_*.jpg
  {
    const W = 256;
    const H = 256;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    // Top amber LED sign
    ctx.fillStyle = '#ffbe2e';
    ctx.fillRect(72, 16, 112, 26);
    // Twin glowing headlights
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
  // 3. STYLIZED TRAIN ROOF (Bright Ribbed Silver-Blue + Grip Catwalk)
  // =========================================================================
  {
    const W = 512;
    const H = 1024;
    const diff = makeCanvas(W, H);
    const bump = makeCanvas(W, H);
    const ctx = diff.ctx;
    const bctx = bump.ctx;

    ctx.fillStyle = '#d3dfec';
    ctx.fillRect(0, 0, W, H);
    bctx.fillStyle = '#888888';
    bctx.fillRect(0, 0, W, H);

    // Bold stylized corrugated roof ribs
    for (let x = 28; x < W - 28; x += 26) {
      ctx.fillStyle = '#e7eff8';
      ctx.fillRect(x, 0, 10, H);
      ctx.fillStyle = '#9db0c4';
      ctx.fillRect(x + 10, 0, 7, H);
      bctx.fillStyle = '#d8d8d8';
      bctx.fillRect(x, 0, 10, H);
      bctx.fillStyle = '#484848';
      bctx.fillRect(x + 10, 0, 7, H);
    }

    // Center non-slip runner grip lane
    ctx.fillStyle = '#5c6b7c';
    ctx.fillRect(156, 0, 200, H);
    ctx.fillStyle = '#334155';
    ctx.fillRect(150, 0, 6, H);
    ctx.fillRect(356, 0, 6, H);
    for (let y = 16; y < H; y += 24) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(172, y, 168, 6);
    }

    // Vibrant yellow safety edge stripes
    ctx.fillStyle = '#facc15';
    ctx.fillRect(14, 0, 16, H);
    ctx.fillRect(W - 30, 0, 16, H);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(30, 0, 4, H);
    ctx.fillRect(W - 34, 0, 4, H);

    // Crisp horizontal panel seams
    for (let y = 128; y < H; y += 128) {
      ctx.fillStyle = 'rgba(30,41,59,0.45)';
      ctx.fillRect(0, y, W, 4);
      bctx.fillStyle = '#383838';
      bctx.fillRect(0, y, W, 4);
    }

    lib.trainRoof = finalizeCanvasTex(diff.canvas, 1, 1, true);
    lib.trainRoofBump = finalizeCanvasTex(bump.canvas, 1, 1, false);
  }

  // =========================================================================
  // 4. CLIMBABLE YELLOW/ORANGE CHEVRON RAMP (High-Contrast Arcade Style)
  // =========================================================================
  {
    const W = 512;
    const H = 512;
    const diff = makeCanvas(W, H);
    const bump = makeCanvas(W, H);
    const ctx = diff.ctx;
    const bctx = bump.ctx;

    ctx.fillStyle = '#3a4b5e';
    ctx.fillRect(0, 0, W, H);
    bctx.fillStyle = '#787878';
    bctx.fillRect(0, 0, W, H);

    // Stylized tread ribs
    for (let y = 12; y < H; y += 24) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(48, y, W - 96, 8);
      bctx.fillStyle = '#c8c8c8';
      bctx.fillRect(48, y, W - 96, 8);
    }

    // Bold orange side rails with dark cartoon outline
    ctx.fillStyle = '#ff7a18';
    ctx.fillRect(0, 0, 46, H);
    ctx.fillRect(W - 46, 0, 46, H);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(46, 0, 7, H);
    ctx.fillRect(W - 53, 0, 7, H);

    // Punchy Subway Surfers yellow upward chevrons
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
    lib.rampBump = finalizeCanvasTex(bump.canvas, 1, 1, false);
  }

  // =========================================================================
  // 5. CRISP STYLIZED SUBWAY BARRIERS (Red/White & Yellow/Black)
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
      // Subtle top gloss & bold cartoon steel rim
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
  // 6. STUDIO HAND-PAINTED GRAFFITI BRICK RETAINING WALL
  // =========================================================================
  lib.wall = loadStudioTexture(loader, './textures/brick_graffiti.jpg', {
    repeatX: 2,
    repeatY: 1,
  });

  // =========================================================================
  // 7. STUDIO HAND-PAINTED STYLIZED CITY FACADES (Warm + Cool + Emissive)
  // =========================================================================
  const facade1 = loadStudioTexture(loader, './textures/city_facade_1.jpg', { repeatX: 1, repeatY: 1 });
  const facade2 = loadStudioTexture(loader, './textures/city_facade_2.jpg', { repeatX: 1, repeatY: 1 });

  // Clean stylized warm night window emissive grid matching the 3x4 facade windows
  const makeFacadeEmissive = (seedOffset) => {
    const r = mulberry32(9900 + seedOffset);
    const { canvas, ctx } = makeCanvas(256, 512);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 256, 512);
    const cols = 3;
    const rows = 4;
    const cw = 256 / cols;
    const ch = 512 / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (r() < 0.62) {
          const warm = r() < 0.78;
          ctx.fillStyle = warm ? '#ffd875' : '#9ed9ff';
          ctx.fillRect(col * cw + 14, row * ch + 28, cw - 28, ch - 52);
          // Window center divider
          ctx.fillStyle = '#000000';
          ctx.fillRect(col * cw + cw * 0.5 - 2, row * ch + 28, 4, ch - 52);
        }
      }
    }
    return finalizeCanvasTex(canvas, 1, 1, true);
  };

  lib.buildingVariants = [
    { map: facade1, tint: 0xffffff, emissiveMap: makeFacadeEmissive(1) },
    { map: facade2, tint: 0xffffff, emissiveMap: makeFacadeEmissive(2) },
    { map: facade1, tint: 0xffe4c4, emissiveMap: makeFacadeEmissive(3) },
    { map: facade2, tint: 0xdcf4ff, emissiveMap: makeFacadeEmissive(4) },
  ];
  lib.building = facade1;

  // =========================================================================
  // 8. CLEAN STYLIZED CONCRETE TUNNEL & SIDEWALK
  // =========================================================================
  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#738294';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 64) {
      ctx.fillStyle = 'rgba(20,30,45,0.28)';
      ctx.fillRect(0, y, W, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(0, y + 4, W, 2);
    }
    for (let x = 0; x < W; x += 128) {
      ctx.fillStyle = 'rgba(20,30,45,0.25)';
      ctx.fillRect(x, 0, 4, H);
    }
    drawGrimeGradient(ctx, W, H, 160, 0, 0.25, '20,28,38');
    // Bold yellow-black tunnel safety stripe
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
    ctx.fillStyle = '#8b95a3';
    ctx.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 128) {
      ctx.fillStyle = 'rgba(30,41,59,0.26)';
      ctx.fillRect(0, y, W, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(0, y + 4, W, 2);
    }
    for (let x = 0; x < W; x += 128) {
      ctx.fillStyle = 'rgba(30,41,59,0.22)';
      ctx.fillRect(x, 0, 4, H);
    }
    lib.asphalt = finalizeCanvasTex(canvas, 2, 3, true);
  }

  // =========================================================================
  // 9. UTILITY SOFT RADIAL GLOW & CONTACT SHADOW TEXTURES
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
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    lib.glowSprite = tex;
  }

  {
    const { canvas, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    g.addColorStop(0, 'rgba(0,0,0,0.58)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    lib.shadowBlob = tex;
  }

  return lib;
}
