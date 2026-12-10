// Compositing, color match, tuned theme grades, and person photo filters

export const GRADES = {
  none: null,
  vintage: { tint: [112, 66, 20], alpha: 0.16, mode: 'color', grain: 0.05, vignette: 0.20 },
  neon: { tint: [255, 0, 170], alpha: 0.18, mode: 'overlay', grain: 0.06, vignette: 0.35 },
  noir: { tint: [128, 128, 128], alpha: 1.00, mode: 'saturation', grain: 0.15, vignette: 0.50 },
  warm: { tint: [255, 170, 90], alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.25 },
  cold: { tint: [90, 150, 255], alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.30 },
};

const PERSON = {
  vintage: { gain: [1.08, 1.01, 0.87], sat: 0.78, contrast: 0.94, lift: 8 },
  neon: { gain: [1.08, 0.93, 1.14], sat: 1.15, contrast: 1.1, lift: 0 },
  noir: { gain: [1.0, 1.0, 1.0], sat: 0.0, contrast: 1.18, lift: -4 },
  warm: { gain: [1.1, 1.02, 0.86], sat: 1.08, contrast: 1.03, lift: 4 },
  cold: { gain: [0.91, 0.99, 1.12], sat: 0.86, contrast: 1.05, lift: 0 },
};

const MOOD_LIGHTING = {
  golden: {
    key: 'rgba(255, 178, 72, 0.34)',
    mid: 'rgba(255, 132, 48, 0.14)',
    shadow: 'rgba(180, 95, 30, 0.05)',
  },
  day: {
    key: 'rgba(255, 250, 240, 0.10)',
    mid: 'rgba(255, 250, 240, 0.03)',
    shadow: 'rgba(0, 0, 0, 0)',
  },
  blue: {
    key: 'rgba(95, 145, 255, 0.28)',
    mid: 'rgba(65, 100, 210, 0.16)',
    shadow: 'rgba(30, 48, 120, 0.12)',
  },
  night: {
    key: 'rgba(255, 180, 88, 0.24)',
    mid: 'rgba(70, 80, 130, 0.12)',
    shadow: 'rgba(18, 26, 60, 0.22)',
  },
  rain: {
    key: 'rgba(115, 170, 240, 0.24)',
    mid: 'rgba(65, 105, 165, 0.14)',
    shadow: 'rgba(30, 48, 85, 0.14)',
  },
  snow: {
    key: 'rgba(210, 232, 255, 0.24)',
    mid: 'rgba(130, 175, 235, 0.12)',
    shadow: 'rgba(85, 125, 190, 0.08)',
  },
};

export function defaultMoodForGrade(grade) {
  if (grade === 'warm' || grade === 'vintage') return 'golden';
  if (grade === 'neon') return 'rain';
  if (grade === 'cold') return 'snow';
  if (grade === 'noir') return 'night';
  return null;
}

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

export function personLighting(p, W, H, grade, mood, strength = 1) {
  const effectiveMood = mood || defaultMoodForGrade(grade);
  const light =
    typeof effectiveMood === 'string' && Object.prototype.hasOwnProperty.call(MOOD_LIGHTING, effectiveMood)
      ? MOOD_LIGHTING[effectiveMood]
      : null;
  if (!light && grade !== 'neon') return;

  p.save();
  p.globalCompositeOperation = 'source-atop';
  p.globalAlpha = strength;

  if (light) {
    // Directional sunlight / ambient cast clipped strictly to the person silhouette
    const g = p.createRadialGradient(W * 0.22, H * 0.16, W * 0.06, W * 0.5, H * 0.5, Math.max(W, H) * 0.95);
    g.addColorStop(0, light.key);
    g.addColorStop(0.55, light.mid);
    g.addColorStop(1, light.shadow);
    p.fillStyle = g;
    p.fillRect(0, 0, W, H);
  }

  if (grade === 'neon') {
    // Dual magenta + cyan neon rim lights on the person
    const rim = p.createLinearGradient(0, 0, W, H * 0.6);
    rim.addColorStop(0, 'rgba(255, 0, 170, 0.24)');
    rim.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
    rim.addColorStop(1, 'rgba(0, 225, 255, 0.22)');
    p.fillStyle = rim;
    p.fillRect(0, 0, W, H);
  }

  p.restore();
}

export function personFilter(p, W, H, grade, mood = null) {
  const ownGrade =
    typeof grade === 'string' && Object.prototype.hasOwnProperty.call(PERSON, grade)
      ? PERSON[grade]
      : null;
  const base = ownGrade || (mood === 'golden' ? PERSON.warm : null);
  if (!base) return;
  // Boost golden-hour warmth when a vintage or warm world uses golden mood
  const goldenBoost = mood === 'golden' && grade !== 'noir';
  const gain = goldenBoost
    ? [base.gain[0] * 1.04, base.gain[1] * 1.01, base.gain[2] * 0.94]
    : base.gain;

  const img = p.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    for (let c = 0; c < 3; c++) {
      let v = gray + (d[i + c] - gray) * base.sat;
      v = (v - 128) * base.contrast + 128 + base.lift;
      const out = v * gain[c];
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

export function composite(
  out,
  W,
  H,
  source,
  mask,
  sceneSlice,
  bgMean,
  filter = null,
  mood = null
) {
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
    if (filter) personFilter(p, W, H, filter, mood);
    personLighting(p, W, H, filter, mood, filter ? 1 : 0.75);
  } else if (filter || mood) {
    // Even without a segmentation mask, apply world lighting to the captured portrait
    if (filter) personFilter(p, W, H, filter, mood);
    personLighting(p, W, H, filter, mood, filter ? 0.85 : 0.6);
  }
  o.drawImage(personCanvas, 0, 0);
}
