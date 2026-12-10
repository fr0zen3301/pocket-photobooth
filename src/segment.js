import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

let seg = null;
let loadingPromise = null;
let lastTs = 0;

export async function loadSegmenter() {
  if (seg) return seg;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const files = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm'
    );
    for (const delegate of ['GPU', 'CPU']) {
      try {
        seg = await ImageSegmenter.createFromOptions(files, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
            delegate,
          },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
        return seg;
      } catch (e) {
        console.warn('segmenter init failed on', delegate, e);
      }
    }
    throw new Error('Segmentation unavailable on this device');
  })().finally(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

export function isSegmenterReady() {
  return Boolean(seg);
}

const maskCv = document.createElement('canvas');
const mctx = maskCv.getContext('2d');
let imgData = null;

export function maskFor(source) {
  if (!seg) return null;
  const ts = Math.max(performance.now(), lastTs + 1);
  lastTs = ts;
  let ok = false;

  try {
    seg.segmentForVideo(source, ts, (res) => {
      const m = res.confidenceMasks && res.confidenceMasks[0];
      if (!m) return;
      const f = m.getAsFloat32Array();
      const w = m.width;
      const h = m.height;
      if (maskCv.width !== w || maskCv.height !== h || !imgData) {
        maskCv.width = w;
        maskCv.height = h;
        imgData = mctx.createImageData(w, h);
        imgData.data.fill(255);
      }
      for (let i = 0, j = 3; i < f.length; i++, j += 4) {
        const a = (f[i] - 0.25) * 637;
        imgData.data[j] = a < 0 ? 0 : a > 255 ? 255 : a;
      }
      mctx.putImageData(imgData, 0, 0);
      ok = true;
    });
  } catch (e) {
    console.warn('segmentForVideo failed', e);
    return null;
  }

  return ok ? maskCv : null;
}
