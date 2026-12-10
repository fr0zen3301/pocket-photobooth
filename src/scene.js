import { isSafeImageUrl, supabase } from './supabase.js';

export const PRESETS = [
  { label: 'Paris 1920s', prompt: 'Paris, 1920s, view of the Eiffel Tower', mood: 'golden' },
  { label: 'Cyberpunk Seoul', prompt: 'Cyberpunk Seoul, 2099, neon street', mood: 'rain' },
  { label: 'Hanok snow', prompt: 'Traditional hanok courtyard in Seoul', mood: 'snow' },
  { label: 'Lunar base', prompt: 'Lunar base window overlooking Earth, 2080', mood: 'day' },
  { label: 'Samarkand', prompt: 'Samarkand, Registan square, 15th century', mood: 'golden' },
];

export const LIGHT_CHIPS = [
  { id: 'golden', label: 'Golden hour' },
  { id: 'day', label: 'Day' },
  { id: 'blue', label: 'Blue hour' },
  { id: 'night', label: 'Night' },
  { id: 'rain', label: 'Rain' },
  { id: 'snow', label: 'Snow' },
];

const SCENE_ERROR = "Couldn't build that world. Try again or choose a preset.";

async function functionErrorReason(error) {
  try {
    const body = await error?.context?.json();
    return body?.error || '';
  } catch {
    return '';
  }
}

function friendlySceneError(reason) {
  if (reason === 'try another world') return "Can't build that world. Try another place.";
  if (reason === 'prompt too short') return 'Type a place and era first';
  if (reason === 'not in session' || reason === 'no session') return 'Rejoin the room to change the world.';
  return SCENE_ERROR;
}

export async function requestScene({ sessionConn, prompt, mood = 'golden', byName = '' }) {
  const clean = String(prompt || '').trim();
  if (clean.length < 3) {
    throw new Error('Type at least 3 characters.');
  }

  sessionConn.send('generating', { prompt: clean, by_name: byName }).catch(() => {});

  let data;
  let reason = '';
  try {
    const response = await supabase.functions.invoke('generate-scene', {
      timeout: 120_000,
      body: {
        prompt: clean,
        session_id: sessionConn.session.id,
        mood,
      },
    });
    data = response.data;
    if (response.error || data?.error || !isSafeImageUrl(data?.scene_url)) {
      reason = data?.error || (await functionErrorReason(response.error));
      throw new Error(SCENE_ERROR);
    }
    await loadSceneImage(data.scene_url);
  } catch {
    sessionConn.send('scene_error', { prompt: clean }).catch(() => {});
    throw new Error(friendlySceneError(reason));
  }

  await sessionConn.send('scene', {
    scene_url: data.scene_url,
    grade: data.grade || 'none',
    mood,
    prompt: clean,
  });

  return data;
}

export async function loadSceneImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  let timer;
  try {
    await Promise.race([
      img.decode(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Scene image timed out.')), 15_000);
      }),
    ]);
    return img;
  } finally {
    clearTimeout(timer);
  }
}
