export function pairShotRows(shots, members, count) {
  const slotByUser = new Map(members.map(({ user_id, slot }) => [user_id, slot]));
  const users = [...new Set(shots.map(({ user_id }) => user_id))].sort(
    (a, b) => (slotByUser.get(a) ?? Infinity) - (slotByUser.get(b) ?? Infinity)
  );
  const sideByUser = new Map();
  for (const { user_id, path } of shots) {
    const side = /-(left|right)\.jpg$/.exec(path)?.[1];
    if (side) sideByUser.set(user_id, side);
  }
  if (users.length === 1 && !sideByUser.size) {
    const [user] = users;
    const slot = slotByUser.get(user);
    sideByUser.set(user, slot > Math.min(...slotByUser.values()) ? 'right' : 'left');
  } else {
    const assigned = new Set(sideByUser.values());
    const free = ['left', 'right'].filter((side) => !assigned.has(side));
    for (const user of users) {
      if (!sideByUser.has(user) && free.length) sideByUser.set(user, free.shift());
    }
  }
  const rows = Array.from({ length: count }, () => ({ left: null, right: null }));
  for (const { user_id, n, path, hidden } of shots) {
    const side = sideByUser.get(user_id);
    if (!hidden && side && rows[n]) rows[n][side] = path;
  }
  return rows;
}
