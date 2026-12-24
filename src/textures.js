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

function finalizeCanvasTex(canvas, repeatX = 1, repeatY = 1, isSRGB = true, clamp = false) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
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
 * Builds the studio-art Texture Library directly matching the user's
 * Nano Banana concept art: warm terracotta/yellow/teal facades, sunny sandy track,
 * graffiti brick walls, star coins, striped shop awnings, and Pixar-style character faces.
 */
export function createTextureLibrary(loadingManager = undefined) {
  const loader = new THREE.TextureLoader(loadingManager);
  const lib = {};
  const rand = mulberry32(42077);

  // =========================================================================
  // 1. STUDIO HAND-PAINTED TRACK LANE & WARM GOLDEN SAND BALLAST SHOULDER
  // =========================================================================
  lib.trackLane = loadStudioTexture(loader, './textures/track_lane.jpg', {
    repeatX: 1,
    repeatY: 11,
  });

  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#cf9e64';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 3800; i++) {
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
  // 3. STYLIZED TRAIN ROOF (Bright Silver-Blue + Grip Catwalk)
  // =========================================================================
  {
    const W = 512;
    const H = 1024;
    const diff = makeCanvas(W, H);
    const bump = makeCanvas(W, H);
    const ctx = diff.ctx;
    const bctx = bump.ctx;

    ctx.fillStyle = '#d8e3ef';
    ctx.fillRect(0, 0, W, H);
    bctx.fillStyle = '#888888';
    bctx.fillRect(0, 0, W, H);

    for (let x = 28; x < W - 28; x += 26) {
      ctx.fillStyle = '#eef4fa';
      ctx.fillRect(x, 0, 10, H);
      ctx.fillStyle = '#a3b5c8';
      ctx.fillRect(x + 10, 0, 7, H);
      bctx.fillStyle = '#d8d8d8';
      bctx.fillRect(x, 0, 10, H);
      bctx.fillStyle = '#484848';
      bctx.fillRect(x + 10, 0, 7, H);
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
      bctx.fillStyle = '#383838';
      bctx.fillRect(0, y, W, 4);
    }

    lib.trainRoof = finalizeCanvasTex(diff.canvas, 1, 1, true);
    lib.trainRoofBump = finalizeCanvasTex(bump.canvas, 1, 1, false);
  }

  // =========================================================================
  // 4. CLIMBABLE YELLOW/ORANGE CHEVRON RAMP
  // =========================================================================
  {
    const W = 512;
    const H = 512;
    const diff = makeCanvas(W, H);
    const bump = makeCanvas(W, H);
    const ctx = diff.ctx;
    const bctx = bump.ctx;

    ctx.fillStyle = '#3e5064';
    ctx.fillRect(0, 0, W, H);
    bctx.fillStyle = '#787878';
    bctx.fillRect(0, 0, W, H);

    for (let y = 12; y < H; y += 24) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(48, y, W - 96, 8);
      bctx.fillStyle = '#c8c8c8';
      bctx.fillRect(48, y, W - 96, 8);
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
    lib.rampBump = finalizeCanvasTex(bump.canvas, 1, 1, false);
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
  // 6. STUDIO HAND-PAINTED GRAFFITI BRICK RETAINING WALL
  // =========================================================================
  lib.wall = loadStudioTexture(loader, './textures/brick_graffiti.jpg', {
    repeatX: 2,
    repeatY: 1,
  });

  // =========================================================================
  // 7. USER'S NANO BANANA CITY FACADES (Warm Terracotta/Yellow + Teal + Loft!)
  // =========================================================================
  const facadeWarm = loadStudioTexture(loader, './textures/facade_user_warm.jpg', { repeatX: 1, repeatY: 1 });
  const facadeTeal = loadStudioTexture(loader, './textures/facade_user_teal.jpg', { repeatX: 1, repeatY: 1 });
  const facadeGold = loadStudioTexture(loader, './textures/facade_user_gold.jpg', { repeatX: 1, repeatY: 1 });
  const facadeBlue = loadStudioTexture(loader, './textures/city_facade_2.jpg', { repeatX: 1, repeatY: 1 });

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

  // Star-embossed gold coin face (matching photo-2.jpg!)
  {
    const S = 256;
    const { canvas, ctx } = makeCanvas(S, S);
    const g = ctx.createRadialGradient(S * 0.38, S * 0.34, 14, S / 2, S / 2, S * 0.52);
    g.addColorStop(0, '#fff4a3');
    g.addColorStop(0.5, '#ffd428');
    g.addColorStop(1, '#d98a00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);

    // Outer embossed coin ring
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

    // Raised 5-point center star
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
  // 10. PIXAR-STYLE CHARACTER FACE TEXTURES (Matching photo-3.jpg & photo-4.jpg!)
  // =========================================================================
  lib.createRunnerFaceTexture = (skinHex = '#f6c39d') => {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = skinHex;
    ctx.fillRect(0, 0, W, H);

    // Warm rosy Pixar cheeks
    for (const cx of [174, 338]) {
      const g = ctx.createRadialGradient(cx, 286, 4, cx, 286, 42);
      g.addColorStop(0, 'rgba(240,120,95,0.36)');
      g.addColorStop(1, 'rgba(240,120,95,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 286, 42, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle cute freckles across nose bridge (photo-3.jpg!)
    ctx.fillStyle = 'rgba(166,95,58,0.45)';
    for (const [fx, fy] of [[186, 280], [198, 286], [210, 278], [302, 278], [314, 286], [326, 280]]) {
      ctx.beginPath();
      ctx.arc(fx, fy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Expressive big brown Pixar eyes with glossy catchlights
    for (const ex of [200, 312]) {
      // Eye white
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, 240, 32, 36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3b2416';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Rich warm brown iris
      const ig = ctx.createRadialGradient(ex, 244, 4, ex, 244, 22);
      ig.addColorStop(0, '#8c4c20');
      ig.addColorStop(0.65, '#4b250e');
      ig.addColorStop(1, '#261105');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.arc(ex, 244, 22, 0, Math.PI * 2);
      ctx.fill();

      // Pupil
      ctx.fillStyle = '#0f0905';
      ctx.beginPath();
      ctx.arc(ex, 244, 11, 0, Math.PI * 2);
      ctx.fill();

      // Specular Pixar eye catchlights
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 7, 232, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + 7, 252, 3.5, 0, Math.PI * 2);
      ctx.fill();

      // Bold expressive dark-brown eyebrow
      ctx.fillStyle = '#3b2112';
      ctx.beginPath();
      ctx.roundRect(ex - 34, 186, 68, 15, 7);
      ctx.fill();
    }

    // Confident warm smile
    ctx.strokeStyle = '#7c4028';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(256, 304, 42, 0.22 * Math.PI, 0.78 * Math.PI);
    ctx.stroke();

    return finalizeCanvasTex(canvas, 1, 1, true, true);
  };

  // Inspector Guard expressive face (angry eyebrows + rosy cheeks — photo-4.jpg!)
  {
    const W = 512;
    const H = 512;
    const { canvas, ctx } = makeCanvas(W, H);
    ctx.fillStyle = '#f2be92';
    ctx.fillRect(0, 0, W, H);

    // Rosy cheeks
    for (const cx of [174, 338]) {
      const g = ctx.createRadialGradient(cx, 280, 6, cx, 280, 48);
      g.addColorStop(0, 'rgba(224,90,72,0.42)');
      g.addColorStop(1, 'rgba(224,90,72,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, 280, 48, 0, Math.PI * 2);
      ctx.fill();
    }

    // Eyes + furrowed angry eyebrows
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

    // Open shouting mouth below mustache
    ctx.fillStyle = '#5c1414';
    ctx.beginPath();
    ctx.ellipse(256, 336, 42, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(224, 318, 64, 12);

    lib.guardFace = finalizeCanvasTex(canvas, 1, 1, true, true);
  }

  // =========================================================================
  // 11. UTILITY SOFT RADIAL GLOW & CONTACT SHADOW TEXTURES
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
