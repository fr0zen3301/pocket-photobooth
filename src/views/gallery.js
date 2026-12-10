import { supabase, ensureSignedIn, publicStorageUrl } from '../supabase.js';
import { buildStrip, shareOrDownloadStrip } from '../strip.js';
import { posesFor } from '../poses.js';

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function mount(root, { code, navigate, toast }) {
  const cleanCode = code.toUpperCase();
  let destroyed = false;
  const objectUrls = [];

  root.innerHTML = `
    <main class="gallery-shell">
      <div class="label">Loading gallery for ${esc(cleanCode)}…</div>
    </main>
  `;

  try {
    await ensureSignedIn();
  } catch {
    // Public read policy allows anon too
  }

  const { data: session, error: sessionErr } = await supabase
    .from('sessions')
    .select('*')
    .eq('code', cleanCode)
    .maybeSingle();

  if (destroyed) return () => {};

  if (sessionErr || !session) {
    root.innerHTML = `
      <main class="home-shell">
        <section class="card">
          <h2 style="margin:0;">Room ${esc(cleanCode)} not found</h2>
          <button id="gal-home" class="btn-primary" type="button">Back to home</button>
        </section>
      </main>
    `;
    root.querySelector('#gal-home').addEventListener('click', () => navigate('/'));
    return () => {};
  }

  const [{ data: members }, { data: rounds }, { data: shots }] = await Promise.all([
    supabase.from('members').select('*').eq('session_id', session.id).order('slot', { ascending: true }),
    supabase.from('rounds').select('*').eq('session_id', session.id).order('created_at', { ascending: false }),
    supabase
      .from('shots')
      .select('*')
      .eq('session_id', session.id)
      .eq('hidden', false)
      .order('n', { ascending: true }),
  ]);

  if (destroyed) return () => {};

  const memberByUser = new Map((members || []).map((m) => [m.user_id, m]));
  const shotsByRound = new Map();
  for (const s of shots || []) {
    if (!shotsByRound.has(s.round_id)) shotsByRound.set(s.round_id, []);
    shotsByRound.get(s.round_id).push(s);
  }

  root.innerHTML = `
    <main class="gallery-shell">
      <header class="gallery-header">
        <div>
          <div class="label">PoBoo Gallery · Room ${esc(cleanCode)}</div>
          <h1 style="margin:4px 0 0;font-size:28px;">${esc(session.prompt || 'Session Strips')}</h1>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-copy-gallery" class="btn-secondary" type="button">Copy link</button>
          <button id="btn-back-booth" class="btn-secondary" type="button">Join booth</button>
        </div>
      </header>

      <section id="gallery-rounds" class="gallery-rounds"></section>
    </main>
  `;

  root.querySelector('#btn-copy-gallery').addEventListener('click', async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: `PoBoo Gallery · ${cleanCode}`, url });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Gallery link copied', 'live');
    } catch {
      toast(url);
    }
  });

  root.querySelector('#btn-back-booth').addEventListener('click', () => {
    navigate(`/?s=${cleanCode}`);
  });

  const roundsEl = root.querySelector('#gallery-rounds');
  const nonEmptyRounds = (rounds || []).filter((r) => (shotsByRound.get(r.id) || []).length > 0);

  if (!nonEmptyRounds.length) {
    roundsEl.innerHTML = `
      <div class="card">
        <p style="margin:0;color:var(--muted);">No photos yet in this room. Press Shoot in the booth to create a 4-cut strip.</p>
      </div>
    `;
  } else {
    for (const r of nonEmptyRounds) {
      const rShots = shotsByRound.get(r.id) || [];
      const poses = posesFor(r.id, session.grade || 'none', r.layout === 'pair');

      if (r.layout === 'pair') {
        // Use session member slot order (lower slot = left, higher slot = right)
        // so a solo-remaining right participant stays on the right panel.
        const sortedMembers = [...(members || [])].sort((a, b) => a.slot - b.slot);
        let leftUid = sortedMembers[0]?.user_id;
        let rightUid = sortedMembers[1]?.user_id;
        const shotUids = [...new Set(rShots.map((s) => s.user_id))].sort(
          (a, b) => (memberByUser.get(a)?.slot ?? 999) - (memberByUser.get(b)?.slot ?? 999)
        );
        if (!leftUid) leftUid = shotUids[0];
        if (!rightUid) rightUid = shotUids.find((id) => id !== leftUid);
        const rows = Array.from({ length: r.shots || 4 }, (_, n) => {
          const leftRow = leftUid ? rShots.find((s) => s.user_id === leftUid && s.n === n) : null;
          const rightRow = rightUid ? rShots.find((s) => s.user_id === rightUid && s.n === n) : null;
          return {
            left: leftRow ? publicStorageUrl('shots', leftRow.path) : null,
            right: rightRow ? publicStorageUrl('shots', rightRow.path) : null,
          };
        });
        await appendStripCard({
          container: roundsEl,
          title: `Pair · ${new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          layout: 'pair',
          rows,
          prompt: session.prompt || '',
          poses,
          filename: `poboo-${cleanCode.toLowerCase()}-pair.jpg`,
        });
      } else {
        // One strip per participant in this round
        const byUser = new Map();
        for (const s of rShots) {
          if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
          byUser.get(s.user_id).push(s);
        }
        for (const [uid, uShots] of byUser.entries()) {
          const member = memberByUser.get(uid);
          const rows = Array.from({ length: r.shots || 4 }, (_, n) => {
            const found = uShots.find((s) => s.n === n);
            return { url: found ? publicStorageUrl('shots', found.path) : null };
          });
          await appendStripCard({
            container: roundsEl,
            title: `${member?.name || `Guest ${(member?.slot ?? 0) + 1}`} · ${new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
            layout: 'solo',
            rows,
            prompt: session.prompt || '',
            poses,
            filename: `poboo-${cleanCode.toLowerCase()}-${(member?.slot ?? 0) + 1}.jpg`,
          });
        }
      }
    }
  }

  async function appendStripCard({ container, title, layout, rows, prompt, poses, filename }) {
    const card = document.createElement('article');
    card.className = 'gallery-card';
    card.innerHTML = `
      <div class="label">${esc(title)}</div>
      <div style="color:var(--muted);font-size:14px;">Rendering strip…</div>
    `;
    container.appendChild(card);

    const blob = await buildStrip({ layout, rows, prompt, poses });
    if (destroyed || !blob) return;

    const previewUrl = URL.createObjectURL(blob);
    objectUrls.push(previewUrl);

    card.innerHTML = `
      <div class="label">${esc(title)}</div>
      <img class="gallery-strip-img" src="${previewUrl}" alt="${esc(title)}" />
      <button class="btn-secondary" type="button">Download strip</button>
    `;
    card.querySelector('button').addEventListener('click', () => {
      shareOrDownloadStrip(blob, filename);
    });
  }

  return () => {
    destroyed = true;
    for (const u of objectUrls) URL.revokeObjectURL(u);
  };
}
