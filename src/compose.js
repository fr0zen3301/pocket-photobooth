// Compositing, color match, tuned theme grades, and person photo filters (no ctx.filter)

export const GRADES = {
  none: null,
  vintage: { tint: [112, 66, 20], alpha: 0.16, mode: 'color', grain: 0.05, vignette: 0.20 },
  neon: { tint: [255, 0, 170], alpha: 0.18, mode: 'overlay', grain: 0.06, vignette: 0.35 },
  noir: { tint: [128, 128, 128], alpha: 1.00, mode: 'saturation', grain: 0.15, vignette: 0.50 },
  warm: { tint: [255, 170, 90], alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.25 },
  cold: { tint: [90, 150, 255], alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.30 },
};

const PERSON = {
  vintage: { gain: [1.05, 1.0, 0.9], sat: 0.75, contrast: 0.92, lift: 8 },
  neon: { gain: [1.04, 0.96, 1.08], sat: 1.1, contrast: 1.08, lift: 0 },
  warm: { gain: [1.05, 1.01, 0.94], sat: 1.05, contrast: 1.0, lift: 3 },
  cold: { gain: [0.94, 1.0, 1.08], sat: 0.85, contrast: 1.04, lift: 0 },
};

// Reusable 256x256 grain pattern canvas
const noiseCanvas = document.createElement('canvas');
noiseCanvas.width = 256;
noiseCanvas.height = 256;
(() => {
  const nctx = noiseCanvas.getContext('2d');
  const data = nctx.createImageData(256, 256);
  for (let i = 0; i < data.data.length; i += 4) {
    const v = Math.floor(Math.random() * 256);
    data.data[i] = v;
    data.data[i + 1] = v;
    data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  nctx.putImageData(data, 0, 0);
})();

const personCanvas = document.createElement('canvas');

export function createDefaultScene() {
  const c = document.createElement('canvas');
  c.width = 1536;
  c.height = 1024;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 1536, 1024);
  g.addColorStop(0, '#1B1D2B');
  g.addColorStop(0.5, '#2A2540');
  g.addColorStop(1, '#1E3A2F');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1536, 1024);

  // Subtle architectural horizon glow
  const glow = ctx.createRadialGradient(768, 420, 40, 768, 420, 620);
  glow.addColorStop(0, 'rgba(203, 191, 255, 0.25)');
  glow.addColorStop(0.6, 'rgba(168, 221, 184, 0.08)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1536, 1024);
  return c;
}

export function coverCrop(vw, vh, r) {
  if (vw / vh > r) {
    const sw = vh * r;
    return [(vw - sw) / 2, 0, sw, vh];
  }
  const sh = vw / r;
  return [0, (vh - sh) * 0.4, vw, sh];
}

// Crop any scene image to 3:2, then slice 'left', 'right', or 'center' (each 3:4)
export function sliceScene(sceneSource, sliceMode = 'center', outW = 720, outH = 960) {
  const sw0 = sceneSource.naturalWidth || sceneSource.width;
  const sh0 = sceneSource.naturalHeight || sceneSource.height;
  const [cx, cy, cw, ch] = coverCrop(sw0, sh0, 3 / 2);

  let sx = cx;
  let sw = cw / 2;
  if (sliceMode === 'left') {
    sx = cx;
    sw = cw / 2;
  } else if (sliceMode === 'right') {
    sx = cx + cw / 2;
    sw = cw / 2;
  } else {
    // center 3:4 crop of the 3:2 area (half the width, centered)
    sx = cx + cw / 4;
    sw = cw / 2;
  }

  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  c.getContext('2d').drawImage(sceneSource, sx, cy, sw, ch, 0, 0, outW, outH);
  return c;
}

export function computeBgMean(sceneSource) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d');
  ctx.drawImage(sceneSource, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  let r = 0;
  let g = 0;
  let b = 0;
  const n = 16 * 16;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

export function colorMatch(p, W, H, bgMean) {
  if (!bgMean) return;
  const [r, g, b] = bgMean;
  p.globalCompositeOperation = 'source-atop';
  p.fillStyle = `rgba(${r},${g},${b},0.18)`;
  p.fillRect(0, 0, W, H);
  p.globalCompositeOperation = 'source-over';
}

export function personFilter(p, W, H, grade) {
  const f = PERSON[grade];
  if (!f) return;
  const img = p.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    for (let c = 0; c < 3; c++) {
      let v = gray + (d[i + c] - gray) * f.sat;
      v = (v - 128) * f.contrast + 128 + f.lift;
      const out = v * f.gain[c];
      d[i + c] = out < 0 ? 0 : out > 255 ? 255 : out;
    }
  }
  p.putImageData(img, 0, 0);
}

export function applyGrade(o, W, H, gradeName, strength = 1) {
  const g = typeof gradeName === 'string' ? GRADES[gradeName] : gradeName;
  if (!g) return;
  o.save();
  o.globalCompositeOperation = g.mode;
  o.globalAlpha = g.mode === 'saturation' ? g.alpha : g.alpha * strength;
  o.fillStyle = `rgb(${g.tint[0]},${g.tint[1]},${g.tint[2]})`;
  o.fillRect(0, 0, W, H);

  if (g.grain > 0) {
    o.globalAlpha = g.grain * strength;
    o.globalCompositeOperation = 'overlay';
    o.fillStyle = o.createPattern(noiseCanvas, 'repeat');
    o.fillRect(0, 0, W, H);
  }

  if (g.vignette > 0) {
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'multiply';
    const v = o.createRadialGradient(
      W / 2,
      H / 2,
      Math.min(W, H) * 0.35,
      W / 2,
      H / 2,
      Math.max(W, H) * 0.75
    );
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, `rgba(0,0,0,${(g.vignette * strength).toFixed(3)})`);
    o.fillStyle = v;
    o.fillRect(0, 0, W, H);
  }
  o.restore();
}

export function composite(out, W, H, source, mask, sceneSlice, bgMean, filter = null) {
  const o = out.getContext('2d');
  if (sceneSlice) {
    o.drawImage(sceneSlice, 0, 0, W, H);
  } else {
    o.fillStyle = '#1F2025';
    o.fillRect(0, 0, W, H);
  }

  const vw = source.videoWidth || source.width;
  const vh = source.videoHeight || source.height;
  if (!vw || !vh) return;

  if (personCanvas.width !== W || personCanvas.height !== H) {
    personCanvas.width = W;
    personCanvas.height = H;
  }
  const p = personCanvas.getContext('2d');
  p.globalCompositeOperation = 'source-over';
  p.clearRect(0, 0, W, H);
  p.save();
  p.setTransform(-1, 0, 0, 1, W, 0);
  const [sx, sy, sw, sh] = coverCrop(vw, vh, W / H);
  p.drawImage(source, sx, sy, sw, sh, 0, 0, W, H);
  if (mask) {
    const kx = mask.width / vw;
    const ky = mask.height / vh;
    p.globalCompositeOperation = 'destination-in';
    p.drawImage(mask, sx * kx, sy * ky, sw * kx, sh * ky, 0, 0, W, H);
  }
  p.restore();

  if (mask) {
    colorMatch(p, W, H, bgMean);
    if (filter) personFilter(p, W, H, filter);
  }
  o.drawImage(personCanvas, 0, 0);
}
