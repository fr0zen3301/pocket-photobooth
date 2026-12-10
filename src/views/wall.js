import QRCode from 'qrcode';
import { connectSession } from '../session.js';
import { supabase, publicStorageUrl } from '../supabase.js';
import { serverNow, fireAt } from '../clock.js';
import { PRESETS, requestScene } from '../scene.js';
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
  let countdownTimer = null;
  let activeCancels = [];
  let activeRoundId = null;
  const seenRounds = new Set();
  const shotTiles = new Map();
  const hiddenShotIds = new Set();

  root.innerHTML = `
    <main class="home-shell">
      <div class="card" style="text-align:center;">
        <div class="label">Opening projector wall ${esc(cleanCode)}…</div>
      </div>
    </main>
  `;

  let currentGrade = 'none';
  let currentPrompt = '';

  let conn;
  try {
    conn = await connectSession({
      code: cleanCode,
      isWall: true,
      name: 'Wall',
      callbacks: {
        onPresence: (list) => updateCount(list.length),
        onGenerating: ({ prompt, by_name }) => {
          showGenerating(by_name ? `${by_name} is building ${prompt}…` : `Building ${prompt}…`);
        },
        onScene: ({ grade, prompt }) => {
          hideGenerating();
          currentGrade = grade || 'none';
          if (prompt !== undefined) {
            currentPrompt = prompt || '';
            updateWorldLabel();
          }
        },
        onSceneError: () => hideGenerating(),
        onRound: (payload) => handleWallRound(payload),
        onShotRow: (row) => addShotTile(row, true),
        onShotHidden: removeShotTile,
        onShotHideBroadcast: (payload) => checkHiddenShot(payload?.shot_id),
      },
    });
  } catch (err) {
    root.innerHTML = `
      <main class="home-shell">
        <section class="card">
          <h2 style="margin:0;">${esc(err?.message || 'Room not found')}</h2>
          <button id="wall-home" class="btn-primary" type="button">Back to home</button>
        </section>
      </main>
    `;
    root.querySelector('#wall-home').addEventListener('click', () => navigate('/'));
    return () => {};
  }

  if (destroyed) {
    conn.destroy();
    return () => {};
  }

  const isHost = conn.session.host === conn.user.id;
  currentPrompt = conn.session.prompt || '';
  currentGrade = conn.session.grade || 'none';
  const joinUrl = `${window.location.origin}/?s=${cleanCode}`;

  root.innerHTML = `
    <main class="wall-shell">
      <div class="wall-main">
        <aside class="wall-sidebar">
          <div style="display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;">
            <div class="label" style="font-size:16px;">Scan to join</div>
            <div class="qr-box">
              <canvas id="wall-qr"></canvas>
            </div>
            <h1 class="wall-code">${esc(cleanCode)}</h1>
            <div class="wall-count">
              <span class="dot-live"></span>
              <span id="wall-count-text">Solo · 0</span>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;align-items:center;gap:12px;width:100%;">
            <div class="label" style="font-size:14px;">Current world</div>
            <div id="wall-world" class="wall-world">${esc(currentPrompt || 'Waiting for a world…')}</div>
            <button id="wall-gallery-btn" class="btn-secondary" type="button" style="width:100%;">Open gallery</button>
          </div>
        </aside>

        <section class="wall-mosaic-wrap">
          <div id="wall-empty" class="wall-empty">
            <div>Scan the QR code to join.</div>
            <div style="font-size:20px;color:var(--subtle);">Photos appear here live when someone presses Shoot.</div>
          </div>
          <div id="wall-grid" class="wall-grid"></div>
          <div id="wall-overlay" class="wall-overlay hidden">
            <div id="wall-countdown" class="wall-countdown">3</div>
            <div id="wall-pose" class="wall-pose"></div>
          </div>
          <div id="wall-shimmer" class="shimmer-overlay hidden">
            <div id="wall-shimmer-text" class="shimmer-text" style="font-size:32px;">Building world…</div>
          </div>
        </section>
      </div>

      <footer class="wall-bar">
        <input
          id="wall-prompt-input"
          class="input"
          type="text"
          maxlength="200"
          placeholder="Type any place in history — e.g. Paris, 1920s"
          value="${esc(currentPrompt)}"
        />
        <div class="chips-wrap">
          ${PRESETS.map(
            (p, i) => `<button class="chip" data-preset="${i}" type="button" style="min-height:48px;font-size:16px;padding:8px 16px;">${esc(p.label)}</button>`
          ).join('')}
        </div>
        <button id="wall-build-btn" class="btn-secondary" type="button" style="min-height:56px;font-size:18px;padding:0 22px;">Build</button>
        <button id="wall-shoot-btn" class="btn-primary" type="button">Shoot</button>
      </footer>
    </main>
  `;

  const qrCanvas = root.querySelector('#wall-qr');
  const countText = root.querySelector('#wall-count-text');
  const worldEl = root.querySelector('#wall-world');
  const emptyEl = root.querySelector('#wall-empty');
  const gridEl = root.querySelector('#wall-grid');
  const overlayEl = root.querySelector('#wall-overlay');
  const countdownEl = root.querySelector('#wall-countdown');
  const poseEl = root.querySelector('#wall-pose');
  const shimmerEl = root.querySelector('#wall-shimmer');
  const shimmerTextEl = root.querySelector('#wall-shimmer-text');
  const promptInput = root.querySelector('#wall-prompt-input');
  const buildBtn = root.querySelector('#wall-build-btn');
  const shootBtn = root.querySelector('#wall-shoot-btn');

  QRCode.toCanvas(qrCanvas, joinUrl, { width: 280, margin: 4 }).catch(() => {});

  function updateCount(n) {
    const layout = n <= 1 ? 'Solo' : n === 2 ? 'Pair' : 'Group';
    countText.textContent = `${layout} · ${n}`;
  }

  function updateWorldLabel() {
    worldEl.textContent = currentPrompt || 'Waiting for a world…';
    if (document.activeElement !== promptInput && currentPrompt) {
      promptInput.value = currentPrompt;
    }
  }

  function showGenerating(text) {
    shimmerTextEl.textContent = text;
    shimmerEl.classList.remove('hidden');
  }

  function hideGenerating() {
    shimmerEl.classList.add('hidden');
  }

  function removeShotTile(shotId) {
    if (destroyed) return;
    hiddenShotIds.add(shotId);
    shotTiles.get(shotId)?.remove();
    shotTiles.delete(shotId);
    emptyEl.classList.toggle('hidden', shotTiles.size > 0);
  }

  async function checkHiddenShot(shotId) {
    if (destroyed || typeof shotId !== 'string' || hiddenShotIds.has(shotId)) return;
    const { data, error } = await supabase
      .from('shots')
      .select('id')
      .eq('session_id', conn.session.id)
      .eq('id', shotId)
      .eq('hidden', false)
      .maybeSingle();
    if (!error && !data) removeShotTile(shotId);
  }

  function addShotTile(shot, isFresh = false) {
    if (destroyed || !shot || shot.hidden || hiddenShotIds.has(shot.id) || shotTiles.has(shot.id)) return;
    const url = publicStorageUrl('shots', shot.path);
    if (!url) return;

    const tile = document.createElement(isHost ? 'button' : 'div');
    tile.className = `wall-tile ${isFresh ? 'fresh' : ''}`;
    tile.dataset.shotId = shot.id;
    const img = document.createElement('img');
    img.src = url;
    img.alt = 'Session photo';
    img.loading = 'lazy';
    tile.appendChild(img);

    if (isHost) {
      tile.type = 'button';
      tile.title = 'Hide this photo';
      tile.setAttribute('aria-label', 'Hide this photo');
      tile.addEventListener('click', async () => {
        if (!window.confirm('Hide this photo from the wall?')) return;
        const { error } = await supabase
          .from('shots')
          .update({ hidden: true })
          .eq('id', shot.id)
          .select('id')
          .single();
        if (!error) {
          removeShotTile(shot.id);
          await conn.send('shot_hidden', { shot_id: shot.id });
        } else {
          toast('Could not hide photo', 'error');
        }
      });
    }

    shotTiles.set(shot.id, tile);
    emptyEl.classList.add('hidden');
    gridEl.prepend(tile);
    if (isFresh) {
      setTimeout(() => tile.classList.remove('fresh'), 1500);
    }
  }

  // Load existing visible shots (newest 120)
  supabase
    .from('shots')
    .select('*')
    .eq('session_id', conn.session.id)
    .eq('hidden', false)
    .order('created_at', { ascending: false })
    .limit(120)
    .then(({ data }) => {
      if (destroyed || !data) return;
      for (const s of [...data].reverse()) addShotTile(s, false);
    });

  function handleWallRound({ round_id, shoot_at_ms, shots = 4, gap_ms = 4000, layout = 'group' }) {
    if (!round_id || seenRounds.has(round_id)) return;
    seenRounds.add(round_id);
    activeRoundId = round_id;

    activeCancels.forEach((c) => c());
    activeCancels = [];
    if (countdownTimer) clearInterval(countdownTimer);

    const poses = posesFor(round_id, currentGrade, layout === 'pair');
    let activeShotIdx = 0;

    overlayEl.classList.remove('hidden');
    poseEl.textContent = poses[0] || '';
    shootBtn.disabled = true;

    countdownTimer = setInterval(() => {
      if (destroyed) return;
      const now = serverNow();
      const target = shoot_at_ms + activeShotIdx * gap_ms;
      const secLeft = Math.ceil((target - now) / 1000);
      if (secLeft >= 1 && secLeft <= 3) {
        countdownEl.textContent = String(secLeft);
        countdownEl.classList.remove('hidden');
      } else {
        countdownEl.textContent = secLeft > 3 ? String(secLeft) : '📸';
      }
    }, 80);

    for (let n = 0; n < shots; n++) {
      const t = shoot_at_ms + n * gap_ms;
      const cancel = fireAt(t, () => {
        if (destroyed) return;
        activeShotIdx = Math.min(n + 1, shots - 1);
        shootBtn.textContent = `Shot ${n + 1} / ${shots}`;
        if (n + 1 < shots && poses[n + 1]) {
          poseEl.textContent = poses[n + 1];
        }
        if (n === shots - 1) {
          setTimeout(() => {
            if (destroyed || activeRoundId !== round_id) return;
            if (countdownTimer) clearInterval(countdownTimer);
            overlayEl.classList.add('hidden');
            shootBtn.disabled = false;
            shootBtn.textContent = 'Shoot';
          }, 1200);
        }
      });
      activeCancels.push(cancel);
    }
  }

  async function triggerWorld(promptVal, moodVal = 'golden') {
    if (buildBtn.disabled) return;
    if (!promptVal || promptVal.trim().length < 3) {
      toast('Type a place and era first', 'error');
      return;
    }
    buildBtn.disabled = true;
    try {
      await requestScene({
        sessionConn: conn,
        prompt: promptVal.trim(),
        mood: moodVal,
        byName: 'Stage',
      });
    } catch (e) {
      hideGenerating();
      toast(e?.message || "Couldn't build that world.", 'error');
    } finally {
      buildBtn.disabled = false;
    }
  }

  buildBtn.addEventListener('click', () => triggerWorld(promptInput.value, 'golden'));
  promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') triggerWorld(promptInput.value, 'golden');
  });

  root.querySelectorAll('.wall-bar [data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PRESETS[Number(btn.dataset.preset)];
      promptInput.value = p.prompt;
      triggerWorld(p.prompt, p.mood);
    });
  });

  shootBtn.addEventListener('click', async () => {
    shootBtn.disabled = true;
    try {
      await conn.startRound();
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.toLowerCase().includes('round already running')) {
        toast('Already shooting');
      } else {
        toast(msg || 'Could not start round', 'error');
      }
      shootBtn.disabled = false;
    }
  });

  root.querySelector('#wall-gallery-btn').addEventListener('click', () => {
    navigate(`/?s=${cleanCode}&view=gallery`);
  });

  return () => {
    destroyed = true;
    if (countdownTimer) clearInterval(countdownTimer);
    activeCancels.forEach((c) => c());
    conn.destroy();
  };
}
