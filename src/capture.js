import { supabase } from './supabase.js';
import { freezeFrame, isCameraReady } from './camera.js';
import { maskFor } from './segment.js';
import { composite, applyGrade } from './compose.js';

const shotCv = document.createElement('canvas');
shotCv.width = 720;
shotCv.height = 960;

async function uploadWithRetry(path, blob, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const up = await supabase.storage
      .from('shots')
      .upload(path, blob, { contentType: 'image/jpeg' });
    if (!up.error || String(up.error.statusCode) === '409') {
      return true;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 900));
    }
  }
  return false;
}

export async function captureAndUpload({
  sessionConn,
  video,
  sceneSlice,
  bgMean,
  grade,
  mood = null,
  roundId,
  panel,
  n,
  onThumb,
}) {
  if (!isCameraReady(video)) return null;

  const frame = freezeFrame(video);
  const mask = maskFor(frame);
  composite(shotCv, 720, 960, frame, mask, sceneSlice, bgMean, grade, mood);
  applyGrade(shotCv.getContext('2d'), 720, 960, grade, 1);

  const blob = await new Promise((resolve) => shotCv.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) return null;

  // Immediate local preview while upload completes
  const localUrl = URL.createObjectURL(blob);
  onThumb?.(n, localUrl, true);

  const userId = sessionConn.user.id;
  const sessionId = sessionConn.session.id;
  const slot = sessionConn.member?.slot ?? 0;
  const path = `${userId}/${sessionId}/${roundId}-${n}${panel ? `-${panel}` : ''}.jpg`;

  const uploaded = await uploadWithRetry(path, blob, 1);
  if (!uploaded) return null;

  await supabase.from('shots').upsert(
    {
      session_id: sessionId,
      round_id: roundId,
      user_id: userId,
      n,
      path,
    },
    { onConflict: 'round_id,user_id,n', ignoreDuplicates: true }
  );

  const url = supabase.storage.from('shots').getPublicUrl(path).data.publicUrl;

  if (panel) {
    await sessionConn.send('shot', {
      round_id: roundId,
      user_id: userId,
      slot,
      panel,
      n,
      url,
    });
  }

  onThumb?.(n, url, false);
  setTimeout(() => URL.revokeObjectURL(localUrl), 10_000);
  return url;
}
