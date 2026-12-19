import * as THREE from 'three/webgpu';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise2D(seed: number) {
  const rand = mulberry32(seed);
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];

  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const grad = (h: number, x: number, y: number) => {
    const g = h & 7;
    const u = g < 4 ? x : y;
    const v = g < 4 ? y : x;
    return ((g & 1) ? -u : u) + ((g & 2) ? -2 * v : 2 * v);
  };

  return (x: number, y: number, periodX = 256, periodY = 256) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = fade(xf);
    const v = fade(yf);
    const x0 = ((xi % periodX) + periodX) % periodX;
    const x1 = ((x0 + 1) % periodX + periodX) % periodX;
    const y0 = ((yi % periodY) + periodY) % periodY;
    const y1 = ((y0 + 1) % periodY + periodY) % periodY;

    const aa = perm[perm[x0 & 255] + (y0 & 255)];
    const ab = perm[perm[x0 & 255] + (y1 & 255)];
    const ba = perm[perm[x1 & 255] + (y0 & 255)];
    const bb = perm[perm[x1 & 255] + (y1 & 255)];

    const n0 = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
    const n1 = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);
    return lerp(n0, n1, v) * 0.5 + 0.5;
  };
}

/** Gas giant layered turbulent cloud texture (tileable horizontally). */
export function createGasGiantTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const n1 = makeNoise2D(42);
  const n2 = makeNoise2D(137);

  // Palette inspired by Saturn/Interstellar Gargantua/Dune muted golden-ochre + cool slate-blue bands
  const stops: Array<[number, number, number, number]> = [
    [0.0, 42, 54, 70],
    [0.18, 92, 96, 104],
    [0.32, 168, 146, 118],
    [0.44, 198, 168, 128],
    [0.54, 128, 114, 102],
    [0.64, 210, 182, 142],
    [0.74, 144, 128, 112],
    [0.86, 86, 98, 116],
    [1.0, 38, 48, 66],
  ];

  const samplePalette = (t: number): [number, number, number] => {
    const c = Math.max(0, Math.min(1, t));
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (c >= a[0] && c <= b[0]) {
        const f = (c - a[0]) / (b[0] - a[0]);
        return [
          a[1] + (b[1] - a[1]) * f,
          a[2] + (b[2] - a[2]) * f,
          a[3] + (b[3] - a[3]) * f,
        ];
      }
    }
    return [100, 100, 100];
  };

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const poleFade = Math.sin(v * Math.PI);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const sx = u * 8;
      const sy = v * 12;
      const warp1 = n1(sx, sy, 8, 12) - 0.5;
      const warp2 = n2(sx * 2.0 + warp1 * 1.4, sy * 2.2, 16, 26) - 0.5;
      const fine = n1(sx * 4.0, sy * 6.0 + warp2 * 0.8, 32, 72) - 0.5;

      const bandV = v + warp1 * 0.045 + warp2 * 0.022 + fine * 0.008;
      const [r, g, b] = samplePalette(bandV);

      // Subtle atmospheric storm eye oval
      const dx = (u - 0.62) * 3.8;
      const dy = (v - 0.42) * 14.0;
      const stormDist = Math.sqrt(dx * dx + dy * dy);
      const storm = Math.exp(-stormDist * stormDist * 1.35) * 0.35;

      const detail = 1.0 + fine * 0.14 + (0.5 - Math.abs(v - 0.5)) * 0.1;
      const lum = (0.72 + 0.28 * poleFade) * detail;
      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.max(0, (r * lum + storm * 48)));
      data[idx + 1] = Math.min(255, Math.max(0, (g * lum + storm * 28)));
      data[idx + 2] = Math.min(255, Math.max(0, (b * lum + storm * 12)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Planetary translucent ice-crystal ring radial texture. */
export function createPlanetRingTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 16;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(808);

  const img = ctx.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const t = x / (w - 1);
    // Dramatic Cassini-style divisions + fine icy ringlets
    const outerFade = Math.min(1, Math.min(t / 0.06, (1 - t) / 0.07));
    const gap1 = 1.0 - Math.exp(-Math.pow((t - 0.56) / 0.032, 2)) * 0.94;
    const gap2 = 1.0 - Math.exp(-Math.pow((t - 0.78) / 0.015, 2)) * 0.88;
    const gap3 = 1.0 - Math.exp(-Math.pow((t - 0.24) / 0.018, 2)) * 0.55;
    const ringlets =
      0.58 +
      0.24 * Math.sin(t * 95.0) +
      0.16 * Math.sin(t * 230.0 + 1.2) +
      0.10 * Math.cos(t * 420.0) +
      (rand() - 0.5) * 0.06;

    const alpha = Math.max(0, Math.min(1, outerFade * gap1 * gap2 * gap3 * ringlets * 0.82));
    // Warm sunlit dust mixed with pale ice-blue crystal zones
    const iceMix = Math.max(0, Math.min(1, Math.sin(t * Math.PI * 2.4 + 0.5) * 0.5 + 0.5));
    const r = 196 + (222 - 196) * (1 - iceMix) - 24 * iceMix;
    const g = 188 + (205 - 188) * (1 - iceMix) - 6 * iceMix;
    const b = 176 + (175 - 176) * (1 - iceMix) + 18 * iceMix;

    for (let y = 0; y < h; y++) {
      const idx = (y * w + x) * 4;
      img.data[idx] = Math.round(r);
      img.data[idx + 1] = Math.round(g);
      img.data[idx + 2] = Math.round(b);
      img.data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Procedural fallback panel PBR textures for hull/metal when GLB is absent. */
export function createHullPanelMaps(
  size = 512,
  tone: 'ceramic' | 'titanium' = 'ceramic'
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const rand = mulberry32(tone === 'ceramic' ? 11 : 77);
  const cMap = document.createElement('canvas');
  const cRough = document.createElement('canvas');
  const cBump = document.createElement('canvas');
  cMap.width = cRough.width = cBump.width = size;
  cMap.height = cRough.height = cBump.height = size;
  const gm = cMap.getContext('2d')!;
  const gr = cRough.getContext('2d')!;
  const gb = cBump.getContext('2d')!;

  const base = tone === 'ceramic' ? [205, 207, 204] : [88, 96, 108];
  gm.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
  gm.fillRect(0, 0, size, size);
  gr.fillStyle = tone === 'ceramic' ? '#8c8c8c' : '#585858';
  gr.fillRect(0, 0, size, size);
  gb.fillStyle = '#b0b0b0';
  gb.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const ch = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const delta = (rand() - 0.5) * 20;
      gm.fillStyle = `rgb(${Math.round(base[0] + delta)},${Math.round(base[1] + delta)},${Math.round(base[2] + delta)})`;
      gm.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
      const rv = Math.round((tone === 'ceramic' ? 128 : 88) + (rand() - 0.5) * 44);
      gr.fillStyle = `rgb(${rv},${rv},${rv})`;
      gr.fillRect(c * cw + 2, r * ch + 2, cw - 4, ch - 4);
      gm.strokeStyle = 'rgba(20, 24, 30, 0.55)';
      gm.lineWidth = 2;
      gm.strokeRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
      gb.strokeStyle = '#303030';
      gb.lineWidth = 3;
      gb.strokeRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
    }
  }

  const map = new THREE.CanvasTexture(cMap);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const roughnessMap = new THREE.CanvasTexture(cRough);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  const bumpMap = new THREE.CanvasTexture(cBump);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, roughnessMap, bumpMap };
}
