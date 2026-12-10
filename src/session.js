import { supabase, ensureSignedIn, publicStorageUrl } from './supabase.js';
import { syncClock, clock } from './clock.js';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function randomCode() {
  let code = '';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) {
    code += LETTERS[bytes[i] % LETTERS.length];
  }
  return code;
}

export async function createSession({ joinAsParticipant = true, name = '' } = {}) {
  const user = await ensureSignedIn();
  let session = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const { data, error } = await supabase
      .from('sessions')
      .insert({ code })
      .select()
      .single();
    if (!error && data) {
      session = data;
      break;
    }
    if (error?.code !== '23505') {
      throw error;
    }
  }

  if (!session) {
    throw new Error('Could not generate a unique room code. Please try again.');
  }

  let member = null;
  if (joinAsParticipant) {
    const { data, error } = await supabase.rpc('join_session', {
      p_code: session.code,
      p_name: name.trim().slice(0, 24),
    });
    if (error) throw error;
    member = data;
  }

  return { session, member, user };
}

export function toRoundPayload(r) {
  return {
    round_id: r.id,
    shoot_at_ms: Date.parse(r.shoot_at),
    shots: r.shots ?? 4,
    gap_ms: r.gap_ms ?? 4000,
    layout: r.layout ?? 'group',
  };
}

export async function connectSession({ code, isWall = false, name = '', callbacks = {} }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const user = await ensureSignedIn();

  const { data: session, error: sessionError } = await supabase
    .from('sessions')
    .select('*')
    .eq('code', cleanCode)
    .maybeSingle();

  if (sessionError) throw sessionError;
  if (!session) {
    const err = new Error('No room with that code');
    err.code = 'NOT_FOUND';
    throw err;
  }

  let member = null;
  if (!isWall) {
    const { data, error } = await supabase.rpc('join_session', {
      p_code: cleanCode,
      p_name: name.trim().slice(0, 24),
    });
    if (error) throw error;
    member = data;
  }

  const presenceData = {
    user_id: user.id,
    name: (member?.name || name || (isWall ? 'Wall' : `Guest ${(member?.slot ?? 0) + 1}`)).slice(0, 24),
    slot: member ? member.slot : -1,
    ready: false,
    wall: isWall,
  };

  let latestPresence = [];

  const computeParticipants = (state) => {
    const list = [];
    for (const [key, metas] of Object.entries(state || {})) {
      if (!metas || !metas.length) continue;
      const m = metas[metas.length - 1];
      if (!m.wall) {
        list.push({
          user_id: m.user_id || key,
          name: m.name || `Guest ${(m.slot ?? 0) + 1}`,
          slot: typeof m.slot === 'number' ? m.slot : 999,
          ready: Boolean(m.ready),
        });
      }
    }
    list.sort((a, b) => a.slot - b.slot);
    return list;
  };

  const ch = supabase.channel(`session:${cleanCode}`, {
    config: {
      broadcast: { self: true },
      presence: { key: user.id },
    },
  });

  ch.on('broadcast', { event: 'scene' }, ({ payload }) => callbacks.onScene?.(payload));
  ch.on('broadcast', { event: 'generating' }, ({ payload }) => callbacks.onGenerating?.(payload));
  ch.on('broadcast', { event: 'scene_error' }, ({ payload }) => callbacks.onSceneError?.(payload));
  ch.on('broadcast', { event: 'round' }, ({ payload }) => callbacks.onRound?.(payload));
  ch.on('broadcast', { event: 'shot' }, ({ payload }) => callbacks.onShot?.(payload));
  if (callbacks.onShotHideBroadcast) {
    ch.on('broadcast', { event: 'shot_hidden' }, ({ payload }) => callbacks.onShotHideBroadcast(payload));
  }

  ch.on('presence', { event: 'sync' }, () => {
    latestPresence = computeParticipants(ch.presenceState());
    callbacks.onPresence?.(latestPresence);
  });

  ch.on(
    'postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'rounds', filter: `session_id=eq.${session.id}` },
    ({ new: r }) => callbacks.onRound?.(toRoundPayload(r))
  );

  ch.on(
    'postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'shots', filter: `session_id=eq.${session.id}` },
    ({ new: s }) => callbacks.onShotRow?.(s)
  );

  if (callbacks.onShotHidden) {
    ch.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'shots', filter: `session_id=eq.${session.id}` },
      ({ new: s }) => {
        if (s.hidden) callbacks.onShotHidden(s.id);
      }
    );
  }

  ch.on(
    'postgres_changes',
    { event: 'UPDATE', schema: 'public', table: 'sessions', filter: `id=eq.${session.id}` },
    ({ new: s }) => {
      callbacks.onSessionRow?.(s);
      if (s.scene_path) {
        callbacks.onScene?.({
          scene_url: publicStorageUrl('scenes', s.scene_path),
          grade: s.grade || 'none',
          prompt: s.prompt || '',
        });
      }
    }
  );

  ch.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await ch.track(presenceData);
    }
  });

  const runSync = async () => {
    const res = await syncClock(supabase, 5);
    callbacks.onClockSync?.(res);
  };
  runSync();
  const clockInterval = setInterval(runSync, 60_000);
  const onVis = () => {
    if (document.visibilityState === 'visible') runSync();
  };
  document.addEventListener('visibilitychange', onVis);

  const getParticipants = () => latestPresence;

  const layoutForNow = () => {
    const count = latestPresence.length;
    if (count <= 1) return 'solo';
    if (count === 2) return 'pair';
    return 'group';
  };

  return {
    user,
    session,
    member,
    channel: ch,
    clock,
    participants: getParticipants,
    memberCount: () => latestPresence.length,
    layoutForNow,
    async updatePresence(patch) {
      Object.assign(presenceData, patch);
      try {
        await ch.track(presenceData);
      } catch {
        // ignore if channel not subscribed yet
      }
    },
    send(event, payload) {
      return ch.send({ type: 'broadcast', event, payload });
    },
    async startRound() {
      const layout = layoutForNow();
      const { data, error } = await supabase.rpc('start_round', {
        p_session: session.id,
        p_layout: layout,
      });
      if (error) throw error;
      const payload = toRoundPayload(data);
      await ch.send({ type: 'broadcast', event: 'round', payload });
      return payload;
    },
    destroy() {
      clearInterval(clockInterval);
      document.removeEventListener('visibilitychange', onVis);
      supabase.removeChannel(ch);
    },
  };
}
