import { supabase } from './supabase.js';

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

export async function requestScene({ sessionConn, prompt, mood = 'golden', byName = '' }) {
  const clean = String(prompt || '').trim();
  if (clean.length < 3) {
    throw new Error('Type at least 3 characters.');
  }

  await sessionConn.send('generating', { prompt: clean, by_name: byName });

  const { data, error } = await supabase.functions.invoke('generate-scene', {
    body: {
      prompt: clean,
      session_id: sessionConn.session.id,
      mood,
    },
  });

  if (error || !data?.scene_url) {
    await sessionConn.send('scene_error', { prompt: clean }).catch(() => {});
    throw new Error(error?.message || data?.error || "Couldn't build that world. Try a preset.");
  }

  await sessionConn.send('scene', {
    scene_url: data.scene_url,
    grade: data.grade || 'none',
    prompt: clean,
  });

  return data;
}

export async function loadSceneImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}
