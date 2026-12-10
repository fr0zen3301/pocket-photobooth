export const clock = { offset: 0, rtt: Infinity };

export async function syncClock(supabase, samples = 5) {
  let best = { rtt: Infinity, offset: clock.offset };
  for (let i = 0; i < samples; i++) {
    const t0 = Date.now();
    const { data, error } = await supabase.rpc('server_now');
    const t1 = Date.now();
    if (error || typeof data !== 'number') continue;
    const rtt = t1 - t0;
    if (rtt < best.rtt) {
      best = { rtt, offset: data - (t0 + rtt / 2) };
    }
  }
  if (Number.isFinite(best.rtt)) {
    Object.assign(clock, best);
  }
  return { ...clock };
}

export const serverNow = () => Date.now() + clock.offset;

// Fire fn at a server-time instant, accurate to ~1 frame. Returns a cancel function.
export function fireAt(serverMs, fn) {
  let cancelled = false;
  let timerId = null;
  let rafId = null;

  const tick = () => {
    if (cancelled) return;
    const left = serverMs - serverNow();
    if (left <= 0) {
      fn(left);
      return;
    }
    if (left > 60) {
      timerId = setTimeout(tick, left - 50);
    } else {
      rafId = requestAnimationFrame(tick);
    }
  };

  tick();

  return () => {
    cancelled = true;
    if (timerId !== null) clearTimeout(timerId);
    if (rafId !== null) cancelAnimationFrame(rafId);
  };
}
