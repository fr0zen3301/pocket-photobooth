let activeStream = null;
let activeVideo = null;
let visHandler = null;
let wantCamera = false;

export async function startCamera(video) {
  wantCamera = true;
  activeVideo = video;
  stopTracksOnly();

  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API unavailable. Open this page over HTTPS.');
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
    });
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      throw new Error('Allow camera in Settings, then tap Try again.');
    }
    throw new Error(err?.message || 'Could not start camera.');
  }

  activeStream = stream;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('muted', '');
  video.srcObject = stream;
  await video.play();

  if (!visHandler) {
    visHandler = async () => {
      if (document.visibilityState === 'hidden') {
        stopTracksOnly();
      } else if (document.visibilityState === 'visible' && wantCamera && activeVideo) {
        try {
          await startCamera(activeVideo);
        } catch (e) {
          console.warn('camera restart failed', e);
        }
      }
    };
    document.addEventListener('visibilitychange', visHandler);
  }

  return stream;
}

function stopTracksOnly() {
  if (activeStream) {
    for (const track of activeStream.getTracks()) {
      track.stop();
    }
    activeStream = null;
  }
}

export function stopCamera() {
  wantCamera = false;
  stopTracksOnly();
  if (activeVideo) {
    activeVideo.srcObject = null;
    activeVideo = null;
  }
  if (visHandler) {
    document.removeEventListener('visibilitychange', visHandler);
    visHandler = null;
  }
}

export function isCameraReady(video) {
  return Boolean(video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0);
}

const freezeCv = document.createElement('canvas');
const freezeCtx = freezeCv.getContext('2d');

export function freezeFrame(video) {
  const w = video.videoWidth || 640;
  const h = video.videoHeight || 480;
  freezeCv.width = w;
  freezeCv.height = h;
  freezeCtx.drawImage(video, 0, 0, w, h);
  return freezeCv;
}
