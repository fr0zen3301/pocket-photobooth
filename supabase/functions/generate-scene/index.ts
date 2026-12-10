import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MOODS: Record<string, string> = {
  golden: 'at golden hour, warm low sunlight',
  day: 'in soft daylight',
  blue: 'at blue hour just after sunset, lights coming on',
  night: 'at night, warm street lights',
  rain: 'in light rain, wet reflective ground',
  snow: 'during gentle snowfall, snow on the ground',
};

// Old eras: years 1000-1979, "15th century", named periods, "50 BC". Shared by style AND grade.
const OLD =
  /\b(1[0-8]\d\d|19[0-7]\d)s?\b|\b\d{1,2}(st|nd|rd|th) century\b|\b(medieval|ancient|victorian|vintage|retro|dynasty|joseon|goryeo|edo|shogun|roman|byzantine|ottoman)\b|\b\d+\s?bce?\b/i;

const STYLE_PHOTO = 'Realistic photograph, 35mm film, natural colors';
const STYLE_VINTAGE = 'Vintage film photograph, period-accurate details, subtle film grain';

function gradeFor(text: string, mood: string): string {
  const s = text.toLowerCase();
  if (/\b(noir|black and white|monochrome)\b/.test(s)) return 'noir';
  if (/\b(moon|lunar|space|mars|orbit)\b/.test(s)) return 'cold';
  if (OLD.test(s) || /\b(old|sepia)\b/.test(s)) return 'vintage';
  if (/(cyber|neon|\b20[5-9]\d\b|\b21\d\d\b|future|sci-?fi)/.test(s)) return 'neon';
  if (/\b(snow|winter|ice)\b/.test(s) || ['snow', 'night', 'blue', 'rain'].includes(mood)) return 'cold';
  return 'warm';
}

function buildPrompt(text: string, mood: string): string {
  const style = OLD.test(text) ? STYLE_VINTAGE : STYLE_PHOTO;
  return (
    `${style}. ${text}, ${MOODS[mood] ?? MOODS.golden}. ` +
    'Seen at eye level from an empty open foreground (a terrace, plaza, street or path) where people could stand. ' +
    'The most recognizable landmark of the place is centered in the background. ' +
    'Shallow depth of field, background softly out of focus. ' +
    'Completely empty scene: no people, no crowds, no animals, no text, no signs, no logos. Wide landscape composition.'
  );
}

const BLOCK = ['nude', 'naked', 'gore', 'blood', 'nsfw', 'porn', 'violent', 'weapon'];
const URL_ = Deno.env.get('SUPABASE_URL')!;
const b64bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sha256hex(t: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

class ModerationError extends Error {}

async function generateImage(prompt: string): Promise<{ bytes: Uint8Array; type: string }> {
  const endpoint = Deno.env.get('IMAGE_API_URL');
  const secret = Deno.env.get('IMAGE_API_SECRET');
  if (!endpoint || !secret) {
    throw new Error('Image service not configured');
  }
  const r = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    headers: {
      'Content-Type': 'application/json',
      'x-app-secret': secret,
    },
    body: JSON.stringify({ prompt }),
  });
  if (!r.ok) {
    if (r.status === 400 && /moderat|safety|policy|blocked/i.test(await r.text())) {
      throw new ModerationError();
    }
    throw new Error(`image api returned HTTP ${r.status}`);
  }
  const j = await r.json();
  if (typeof j?.b64_json !== 'string' || !j.b64_json) {
    throw new Error('image api returned no b64_json');
  }
  const bytes = b64bytes(j.b64_json);
  let type;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    type = 'image/jpeg';
  } else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    type = 'image/png';
  } else if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    type = 'image/webp';
  } else {
    throw new Error('Image service returned an unsupported image');
  }
  return { bytes, type };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), {
      status: s,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });

  try {
    const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const {
      data: { user },
    } = await asUser.auth.getUser();
    if (!user) return json({ error: 'unauthorized' }, 401);

    const { prompt, session_id, mood = 'golden' } = await req.json().catch(() => ({}));
    const clean = String(prompt ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (clean.length < 3) return json({ error: 'prompt too short' }, 400);
    if (BLOCK.some((w) => clean.toLowerCase().includes(w))) {
      return json({ error: 'try another world' }, 400);
    }

    const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: s } = await admin
      .from('sessions')
      .select('id, host')
      .eq('id', session_id)
      .maybeSingle();
    if (!s) return json({ error: 'no session' }, 403);

    const { data: m } = await admin
      .from('members')
      .select('user_id')
      .eq('session_id', session_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!m && s.host !== user.id) return json({ error: 'not in session' }, 403);

    const safeMood = MOODS[mood] ? mood : 'golden';
    const hash = await sha256hex(clean.toLowerCase() + '|' + safeMood);
    const path = `${hash}.jpg`;
    const scene_url = admin.storage.from('scenes').getPublicUrl(path).data.publicUrl;

    let cached = false;
    try {
      cached = (await fetch(scene_url, { method: 'HEAD' })).ok;
    } catch {
      cached = false;
    }

    if (!cached) {
      const { bytes, type } = await generateImage(buildPrompt(clean, safeMood));
      const up = await admin.storage
        .from('scenes')
        .upload(path, bytes, { contentType: type, upsert: true });
      if (up.error) return json({ error: 'storage failed' }, 500);
    }

    const grade = gradeFor(clean, safeMood);
    const { error: updateError } = await admin
      .from('sessions')
      .update({ prompt: clean, scene_path: path, grade })
      .eq('id', session_id);
    if (updateError) return json({ error: 'session update failed' }, 500);

    return json({ scene_url, grade, cached });
  } catch (e) {
    if (e instanceof ModerationError) {
      return json({ error: 'try another world' }, 400);
    }
    console.error('Scene generation failed');
    return json({ error: 'generation failed' }, 502);
  }
});
