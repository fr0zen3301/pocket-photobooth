---
name: same-second-scenes
description: |
  Exact spec for AI scene generation in the PoBoo / Same Second app (Supabase Builder Day).
  Use whenever writing or editing: the generate-scene Edge Function, the prompt template
  (buildPrompt, MOODS, style detection), gradeFor(), grade presets, pose packs, the
  "Build world" UI, preset worlds, or anything that calls the image API.
  Do not use for camera, segmentation, clock sync or Realtime code.
---

# Same Second: scene generation spec

This file is the source of truth for scene generation. Where it differs from
`same-second-architecture.html` section 9.3, this file wins (it contains the fixed regex rules).

## 1. Fixed decisions (do not change, do not ask)

> **PoBoo override:** Image generation calls the published Replit image proxy ONLY from the
> `generate-scene` Edge Function using Edge Function secrets `IMAGE_API_URL` and `IMAGE_API_SECRET`
> (`x-app-secret` header, body `{ "prompt": "..." }`, response `{ "b64_json": "..." }`, JPEG 1536×1024).
> Never commit the Replit URL or secrets, and never call OpenAI directly.

| Item | Value |
|---|---|
| Size | `1536x1024` (exact 3:2; pair half = 768 px) |
| Format | JPEG, stored as `image/jpeg` |
| Response | base64 at `b64_json` |
| Secrets | `IMAGE_API_URL`, `IMAGE_API_SECRET`: Edge Function only, never `VITE_`, never in Git |

## 2. Hard rules

1. The user types only a short world ("Paris, 1920s") and taps one light chip. The Edge Function
   builds the full prompt with `buildPrompt()`. Never send the raw user text to the model alone.
2. Do NOT add an LLM step to rewrite, expand or "understand" prompts. It adds 1–3 s and a failure point.
3. Do NOT reword the template sentences in section 3. They were tested. Changes need a Scene Lab test first.
4. The style rule and the grade rule share the same `OLD` regex, so style and grade never disagree.
5. Cache key = SHA-256 of `cleanText.toLowerCase() + '|' + mood`. Same text + same chip = cached image.
6. Every response keeps the CORS headers. Errors return JSON `{ error }`, never HTML.
7. The browser never sees the full prompt, the model name or the key.

## 3. Prompt template (copy exactly)

```ts
const MOODS: Record<string, string> = {
  golden: 'at golden hour, warm low sunlight',
  day:    'in soft daylight',
  blue:   'at blue hour just after sunset, lights coming on',
  night:  'at night, warm street lights',
  rain:   'in light rain, wet reflective ground',
  snow:   'during gentle snowfall, snow on the ground',
};

// Old eras: years 1000–1979, "15th century", named periods, "50 BC". Shared by style AND grade.
const OLD = /\b(1[0-8]\d\d|19[0-7]\d)s?\b|\b\d{1,2}(st|nd|rd|th) century\b|\b(medieval|ancient|victorian|vintage|retro|dynasty|joseon|goryeo|edo|shogun|roman|byzantine|ottoman)\b|\b\d+\s?bce?\b/i;

const STYLE_PHOTO   = 'Realistic photograph, 35mm film, natural colors';
const STYLE_VINTAGE = 'Vintage film photograph, period-accurate details, subtle film grain';

function buildPrompt(text: string, mood: string) {
  const style = OLD.test(text) ? STYLE_VINTAGE : STYLE_PHOTO;
  return `${style}. ${text}, ${MOODS[mood] ?? MOODS.golden}. ` +
    'Seen at eye level from an empty open foreground (a terrace, plaza, street or path) where people could stand. ' +
    'The most recognizable landmark of the place is centered in the background. ' +
    'Shallow depth of field, background softly out of focus. ' +
    'Completely empty scene: no people, no crowds, no animals, no text, no signs, no logos. Wide landscape composition.';
}
```

## 4. Grade rule (fixed order, copy exactly)

Order matters: the first match wins.

```ts
function gradeFor(text: string, mood: string) {
  const s = text.toLowerCase();
  if (/\b(noir|black and white|monochrome)\b/.test(s))                   return 'noir';
  if (/\b(moon|lunar|space|mars|orbit)\b/.test(s))                        return 'cold';
  if (OLD.test(s) || /\b(old|sepia)\b/.test(s))                           return 'vintage';
  if (/(cyber|neon|\b20[5-9]\d\b|\b21\d\d\b|future|sci-?fi)/.test(s))      return 'neon';
  if (/\b(snow|winter|ice)\b/.test(s) || ['snow', 'night', 'blue', 'rain'].includes(mood)) return 'cold';
  return 'warm';
}
```

## 5. Grade presets (canvas blend modes, never `ctx.filter`)

```js
const GRADES = {
  none:    null,
  vintage: { tint: [112, 66, 20],   alpha: 0.16, mode: 'color',      grain: 0.05, vignette: 0.20 },
  neon:    { tint: [255, 0, 170],   alpha: 0.18, mode: 'overlay',    grain: 0.06, vignette: 0.35 },
  noir:    { tint: [128, 128, 128], alpha: 1.00, mode: 'saturation', grain: 0.15, vignette: 0.50 },
  warm:    { tint: [255, 170, 90],  alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.25 },
  cold:    { tint: [90, 150, 255],  alpha: 0.12, mode: 'soft-light', grain: 0.05, vignette: 0.30 },
};
```

## 6. Edge Function input validation and errors

| Check | Response |
|---|---|
| No valid JWT | 401 `{ error: 'unauthorized' }` |
| Text after trim + collapse spaces < 3 chars | 400 `{ error: 'prompt too short' }`; longer than 200 → cut to 200 |
| Text contains a blocklist word | 400 `{ error: 'try another world' }` |
| Caller not member or host of `session_id` | 403 `{ error: 'not in session' }` |
| Upstream returns 400 with a moderation/safety error | 400 `{ error: 'try another world' }` (not 502) |
| Any other upstream or network error | 502 `{ error: 'generation failed' }`, log raw response with `console.error` |
| Success | 200 `{ scene_url, grade, cached }` and update `sessions.prompt, scene_path, grade` |

Unknown `mood` values fall back to `golden`. Abort upstream fetch after 60 s.

## 7. Presets

Exact text + mood (these are the cache keys; do not change spelling or commas):

| Chip label | Text | Mood |
|---|---|---|
| Paris 1920s | Paris, 1920s, view of the Eiffel Tower | golden |
| Cyberpunk Seoul | Cyberpunk Seoul, 2099, neon street | rain |
| Hanok snow | Traditional hanok courtyard in Seoul | snow |
| Lunar base | Lunar base window overlooking Earth, 2080 | day |
| Samarkand | Samarkand, Registan square, 15th century | golden |

Warm the cache once after deploy: tap every preset chip one time.

## 8. Build world UI

- Text input placeholder: `Place, era — e.g. Paris, 1920s`. Max length 200.
- Light chips: Golden hour (default) · Day · Blue hour · Night · Rain · Snow → `golden | day | blue | night | rain | snow`.
- Preset chips from section 7. Tapping a preset sets text + mood and builds immediately.
- One lilac button: `Build world`. Disabled while a build is running.
- While building: broadcast `generating { prompt, by_name }`; every device shows a shimmer and
  `Building {text}…` over the CURRENT scene. Never a blank screen, never a spinner.
- On error: hide shimmer, keep old scene, toast `Couldn't build that world. Try a preset.`
- Scene images load with `img.crossOrigin = 'anonymous'` set before `src`, or the canvas cannot export.

## 9. Pose packs

Use `posesFor(round_id, grade, layout === 'pair')` unchanged.
Grade comes from section 4, so Lunar gets the `cold` pack.
