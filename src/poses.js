const FIRST = 'Big smiles, like normal people';

const PACKS = {
  solo: [
    'Fake-surprised face',
    'Look somewhere dramatic',
    'Slow-motion laugh',
    'Point at the camera',
    'Squint like a detective',
  ],
  pair: [
    'Lean in close',
    'Make a heart together',
    'Point at each other',
    'Squish your cheeks',
    'Back to back, arms crossed',
  ],
  vintage: [
    'Dead-serious 1920s portrait',
    'Tip an invisible hat',
    'Gaze into the distance',
    'You just heard scandalous gossip',
  ],
  neon: [
    'Look up at the neon',
    'Cool hacker stare',
    'Dodge the rain',
    'Point at the hologram',
  ],
  cold: [
    'Shiver like you mean it',
    'Catch a snowflake',
    'Stare at the view in awe',
    'Huddle up for warmth',
  ],
  noir: [
    'Suspicious side-eye',
    'Light an invisible match',
    'You know who did it',
    'Collar up, look away',
  ],
  warm: [
    'Squint at the sun',
    'Wave at someone far away',
    'Tourist photo pose',
    'Point at something amazing',
  ],
};

// Same 4 lines on every phone: seeded by round_id
export function posesFor(roundId, grade, pair) {
  let h = 0;
  for (const c of String(roundId || 'round')) {
    h = (h * 31 + c.charCodeAt(0)) | 0;
  }
  const pool = [...(PACKS[grade] || []), ...(pair ? PACKS.pair : PACKS.solo)];
  const start = Math.abs(h) % pool.length;
  return [
    FIRST,
    pool[start % pool.length],
    pool[(start + 1) % pool.length],
    pool[(start + 2) % pool.length],
  ];
}
