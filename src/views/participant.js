import QRCode from 'qrcode';
import { connectSession } from '../session.js';
import { publicStorageUrl, isSafeImageUrl } from '../supabase.js';
import { serverNow, fireAt } from '../clock.js';
import { startCamera, stopCamera, isCameraReady } from '../camera.js';
import { loadSegmenter, maskFor, isSegmenterReady } from '../segment.js';
import {
  createDefaultScene,
  sliceScene,
  computeBgMean,
  composite,
  applyGrade,
  defaultMoodForGrade,
} from '../compose.js';
import { PRESETS, LIGHT_CHIPS, requestScene, loadSceneImage } from '../scene.js';
import { captureAndUpload } from '../capture.js';
import { posesFor } from '../poses.js';
import { buildStrip, shareOrDownloadStrip } from '../strip.js';

const NAME_KEY = 'poboo_name';
const SHUTTER_PREVIEW_PAUSE_MS = 300;

function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function mount(root, { code, navigate, toast }) {
  const cleanCode = code.toUpperCase();
  const savedName = localStorage.getItem(NAME_KEY) || '';

  root.innerHTML = `
    <main class="phone-shell">
      <div class="card" style="margin:auto;text-align:center;">
        <div class="label">Joining room ${esc(cleanCode)}…</div>
      </div>
    </main>
  `;

  let destroyed = false;
  let rafId = null;
  let activeCancels = [];
  let countdownTimer = null;
  let activeSheet = null;

  // Scene state
  let sceneSource = createDefaultScene();
  let sceneVersion = 0;
  let currentPrompt = '';
  let currentGrade = 'none';
  let currentMood = null;
  let bgMean = computeBgMean(sceneSource);
  let sliceCache = {
    center: sliceScene(sceneSource, 'center'),
    left: sliceScene(sceneSource, 'left'),
    right: sliceScene(sceneSource, 'right'),
  };

  function drawStaticPreview() {
    const cv = root.querySelector('#preview-canvas');
    const vid = root.querySelector('#camera-video');
    if (!cv || (vid && isCameraReady(vid))) return;
    const mode = isShooting ? frozenSliceMode : conn ? sliceModeFor(conn.layoutForNow()) : 'center';
    const slice = sliceCache[mode] || sliceCache.center;
    const ctx = cv.getContext('2d');
    ctx.drawImage(slice, 0, 0, cv.width, cv.height);
    applyGrade(ctx, cv.width, cv.height, currentGrade, 0.5);
  }

  function setScene(img, grade, prompt, mood) {
    const nextMean = computeBgMean(img);
    const nextSlices = {
      center: sliceScene(img, 'center'),
      left: sliceScene(img, 'left'),
      right: sliceScene(img, 'right'),
    };
    sceneSource = img;
    currentGrade = grade || 'none';
    const presetMood =
      prompt !== undefined
        ? PRESETS.find((p) => p.prompt.toLowerCase() === String(prompt || '').toLowerCase())?.mood
        : null;
    currentMood = mood || presetMood || defaultMoodForGrade(currentGrade);
    if (prompt !== undefined) currentPrompt = prompt || '';
    bgMean = nextMean;
    sliceCache = nextSlices;
    updateWorldPill();
    drawStaticPreview();
  }

  async function updateScene({ scene_url, grade, prompt, mood }) {
    if (!isSafeImageUrl(scene_url)) return;
    const version = ++sceneVersion;
    try {
      const img = await loadSceneImage(scene_url);
      if (!destroyed && version === sceneVersion) setScene(img, grade, prompt, mood);
    } catch (e) {
      console.warn('scene load failed', e);
    }
  }

  // Round state
  const seenRounds = new Set();
  let isShooting = false;
  let startingRound = false;
  let nextShutterAt = null;
  let roundLayout = null;
  let frozenSliceMode = null;
  let currentRoundId = null;
  let currentPoses = [];
  let roundShots = [null, null, null, null]; // { url, left, right }
  let segErrorShown = false;

  let conn;
  try {
    conn = await connectSession({
      code: cleanCode,
      isWall: false,
      name: savedName,
      callbacks: {
        onScene: (payload) => {
          hideShimmer();
          return updateScene(payload);
        },
        onGenerating: ({ prompt, by_name }) => {
          showShimmer(by_name ? `${by_name} is building ${prompt}…` : `Building ${prompt}…`);
        },
        onSceneError: () => hideShimmer(),
        onRound: (payload) => handleRound(payload),
        onShot: (payload) => handlePairShot(payload),
        onPresence: (list) => updatePresenceUI(list),
        onClockSync: () => updateDebugLine(),
      },
    });
  } catch (err) {
    root.innerHTML = `
      <main class="home-shell">
        <section class="card">
          <h2 style="margin:0;">${esc(err?.message || 'Could not join room')}</h2>
          <p class="home-sub">Check the 4-letter code and try again.</p>
          <button id="btn-back-home" class="btn-primary" type="button">Back to home</button>
        </section>
      </main>
    `;
    root.querySelector('#btn-back-home').addEventListener('click', () => navigate('/'));
    return () => {};
  }

  if (destroyed) {
    conn.destroy();
    return () => {};
  }

  const mySlot = conn.member?.slot ?? 0;
  const myName = conn.member?.name || savedName || `Guest ${mySlot + 1}`;

  // Apply existing session scene on join
  if (conn.session.scene_path) {
    updateScene({
      scene_url: publicStorageUrl('scenes', conn.session.scene_path),
      grade: conn.session.grade,
      prompt: conn.session.prompt,
    });
  }

  // Render UI
  root.innerHTML = `
    <main class="phone-shell">
      <button id="world-pill" class="world-pill" type="button">
        <span>🌐</span>
        <span id="world-pill-text" class="world-pill-text">Choose a world…</span>
        <span style="color:var(--muted);">✎</span>
      </button>

      <div class="presence-row">
        <div class="presence-left">
          <span class="dot-live"></span>
          <span id="presence-names" class="presence-names">You</span>
        </div>
        <div class="presence-right">
          <span id="presence-count" class="presence-count">Solo · 1</span>
          <button id="btn-invite" class="chip" type="button">Invite</button>
        </div>
      </div>

      <div id="partner-banner" class="banner-live hidden"></div>

      <section class="preview-wrap">
        <canvas id="preview-canvas" class="preview-canvas" width="480" height="640"></canvas>
        <video id="camera-video" class="hidden" playsinline muted></video>
        <div id="seg-pill" class="preview-status-pill hidden">Getting the background ready…</div>
        <div id="camera-gate" class="preview-gate">
          <p id="camera-gate-msg">Tap below to turn on your front camera and step into the scene.</p>
          <button id="btn-start-camera" class="btn-primary" type="button">Start camera</button>
        </div>
        <div id="countdown-bubble" class="countdown-bubble hidden">3</div>
        <div id="pose-strip" class="pose-strip hidden"></div>
        <div id="flash-overlay" class="flash-overlay"></div>
        <div id="shimmer-overlay" class="shimmer-overlay hidden">
          <div id="shimmer-text" class="shimmer-text">Building world…</div>
        </div>
      </section>

      <section id="thumbs-row" class="thumbs-row">
        ${[0, 1, 2, 3]
          .map(
            (n) =>
              `<div class="thumb-slot" data-slot="${n}"><span class="thumb-num">${n + 1}</span></div>`
          )
          .join('')}
      </section>

      <div id="strip-actions" class="strip-actions hidden">
        <button id="btn-save-strip" class="btn-secondary" type="button">Save 4-cut strip</button>
        <button id="btn-open-gallery" class="btn-secondary" type="button">Gallery</button>
      </div>

      <button id="btn-shoot" class="btn-primary" type="button" disabled>Start your camera first</button>

      <div id="debug-line" class="debug-line">
        <span>Room ${esc(cleanCode)}</span>
        <span id="debug-sync">syncing clock…</span>
      </div>
    </main>
  `;

  const worldPill = root.querySelector('#world-pill');
  const worldPillText = root.querySelector('#world-pill-text');
  const presenceNames = root.querySelector('#presence-names');
  const presenceCount = root.querySelector('#presence-count');
  const btnInvite = root.querySelector('#btn-invite');
  const partnerBanner = root.querySelector('#partner-banner');
  const previewCanvas = root.querySelector('#preview-canvas');
  const videoEl = root.querySelector('#camera-video');
  const segPill = root.querySelector('#seg-pill');
  const cameraGate = root.querySelector('#camera-gate');
  const cameraGateMsg = root.querySelector('#camera-gate-msg');
  const btnStartCamera = root.querySelector('#btn-start-camera');
  const countdownBubble = root.querySelector('#countdown-bubble');
  const poseStrip = root.querySelector('#pose-strip');
  const flashOverlay = root.querySelector('#flash-overlay');
  const shimmerOverlay = root.querySelector('#shimmer-overlay');
  const shimmerText = root.querySelector('#shimmer-text');
  const thumbsRow = root.querySelector('#thumbs-row');
  const stripActions = root.querySelector('#strip-actions');
  const btnSaveStrip = root.querySelector('#btn-save-strip');
  const btnOpenGallery = root.querySelector('#btn-open-gallery');
  const btnShoot = root.querySelector('#btn-shoot');
  const debugSync = root.querySelector('#debug-sync');

  function updateWorldPill() {
    worldPillText.textContent = currentPrompt || 'Choose a world…';
  }
  updateWorldPill();

  function showShimmer(text) {
    shimmerText.textContent = text;
    shimmerOverlay.classList.remove('hidden');
  }

  function hideShimmer() {
    shimmerOverlay.classList.add('hidden');
  }

  function sliceModeFor(layout) {
    if (layout !== 'pair') return 'center';
    const parts = conn.participants();
    if (parts.length >= 2) {
      const sorted = [...parts].sort((a, b) => a.slot - b.slot);
      return sorted[0].slot === mySlot ? 'left' : 'right';
    }
    return mySlot === 0 ? 'left' : 'right';
  }

  function updatePresenceUI(list) {
    const count = Math.max(list.length, 1);
    const layout = count <= 1 ? 'solo' : count === 2 ? 'pair' : 'group';
    const label = layout === 'solo' ? 'Solo' : layout === 'pair' ? 'Pair' : 'Group';
    presenceCount.textContent = `${label} · ${count}`;

    const names = list.map((p) => (p.user_id === conn.user.id ? 'You' : p.name));
    presenceNames.textContent = names.length ? names.slice(0, 4).join(' · ') : 'You';

    const partner = layout === 'pair' && list.find((p) => p.user_id !== conn.user.id);
    partnerBanner.classList.toggle('hidden', !partner);
    if (partner) {
      partnerBanner.textContent = `You’re the ${sliceModeFor('pair')} half · paired with ${partner.name}`;
    }
    if (!roundLayout) renderThumbs();
    updateShootButton();
    updateDebugLine();
    drawStaticPreview();
  }

  function updateShootButton() {
    if (isShooting || startingRound) return;
    const partner = conn.layoutForNow() === 'pair' &&
      conn.participants().find((p) => p.user_id !== conn.user.id);
    const message = !isCameraReady(videoEl)
      ? 'Start your camera first'
      : partner && !partner.ready ? 'Waiting for partner’s camera…' : '';
    btnShoot.disabled = Boolean(message);
    btnShoot.textContent = message || 'Shoot';
  }

  function updateDebugLine() {
    const rtt = Number.isFinite(conn.clock.rtt) ? `${Math.round(conn.clock.rtt)}ms` : '…';
    const off = `${Math.round(conn.clock.offset)}ms`;
    const mode = isShooting ? frozenSliceMode : sliceModeFor(conn.layoutForNow());
    debugSync.textContent = `rtt ${rtt} · off ${off} · ${mode}`;
  }

  // Camera start handler (must be inside user click for iOS Safari)
  btnStartCamera.addEventListener('click', async () => {
    btnStartCamera.disabled = true;
    cameraGateMsg.textContent = 'Starting camera…';
    try {
      await startCamera(videoEl, (ready) => {
        if (destroyed) return;
        conn.updatePresence({ ready });
        updateShootButton();
      });
      cameraGate.classList.add('hidden');
      startPreviewLoop();

      if (!isSegmenterReady()) {
        segPill.classList.remove('hidden');
        loadSegmenter()
          .then(() => {
            if (!destroyed) segPill.classList.add('hidden');
          })
          .catch(() => {
            if (!destroyed) {
              segPill.classList.add('hidden');
              if (!segErrorShown) {
                segErrorShown = true;
                toast('Cut-out unavailable on this device — using plain camera.');
              }
            }
          });
      }
    } catch (e) {
      cameraGateMsg.textContent = e?.message || 'Camera permission denied.';
      btnStartCamera.textContent = 'Try again';
      btnStartCamera.disabled = false;
    }
  });

  function startPreviewLoop() {
    if (rafId !== null) return;
    const pctx = previewCanvas.getContext('2d');
    let nextPreviewAt = 0;
    const tick = (now = performance.now()) => {
      if (destroyed) return;
      rafId = requestAnimationFrame(tick);
      if (now < nextPreviewAt || !isCameraReady(videoEl)) return;
      if (nextShutterAt !== null && nextShutterAt - serverNow() <= SHUTTER_PREVIEW_PAUSE_MS) return;

      const sliceMode = isShooting ? frozenSliceMode : sliceModeFor(conn.layoutForNow());
      const slice = sliceCache[sliceMode] || sliceCache.center;
      const mask = isSegmenterReady() ? maskFor(videoEl) : null;
      composite(previewCanvas, 480, 640, videoEl, mask, slice, bgMean, null, currentMood);
      applyGrade(pctx, 480, 640, currentGrade, 0.5);
      nextPreviewAt = performance.now() + 1000 / 30;
    };
    tick();
  }

  // Draw initial background on preview before camera starts
  previewCanvas.getContext('2d').drawImage(sliceCache.center, 0, 0, 480, 640);

  // Flash animation
  function triggerFlash() {
    flashOverlay.classList.remove('firing');
    void flashOverlay.offsetWidth;
    flashOverlay.classList.add('firing');
  }

  // Render thumbnails using DOM nodes (no HTML interpolation of URLs)
  function renderThumbs(freshIndex = -1) {
    const isPair = (roundLayout ?? conn.layoutForNow()) === 'pair';
    const slots = thumbsRow.querySelectorAll('.thumb-slot');
    slots.forEach((slotEl, idx) => {
      slotEl.classList.toggle('pair-slot', isPair);
      slotEl.textContent = '';
      const item = roundShots[idx];
      if (!item) {
        const num = document.createElement('span');
        num.className = 'thumb-num';
        num.textContent = String(idx + 1);
        slotEl.appendChild(num);
      } else if (isPair) {
        const pairBox = document.createElement('div');
        pairBox.className = 'thumb-pair';
        for (const side of ['left', 'right']) {
          const url = item[side];
          if (url && isSafeImageUrl(url)) {
            const img = document.createElement('img');
            img.src = url;
            img.alt = `Shot ${idx + 1} ${side}`;
            pairBox.appendChild(img);
          } else {
            const ph = document.createElement('div');
            ph.style.background = 'var(--surface)';
            pairBox.appendChild(ph);
          }
        }
        slotEl.appendChild(pairBox);
      } else if (item.url && isSafeImageUrl(item.url)) {
        const img = document.createElement('img');
        img.src = item.url;
        img.alt = `Shot ${idx + 1}`;
        slotEl.appendChild(img);
      }
      if (idx === freshIndex) {
        slotEl.classList.add('fresh');
        setTimeout(() => slotEl.classList.remove('fresh'), 1000);
      }
    });
  }

  function handlePairShot({ round_id, slot, panel, n, url }) {
    if (round_id !== currentRoundId || roundLayout !== 'pair') return;
    if (n < 0 || n >= 4 || !isSafeImageUrl(url)) return;
    const parts = conn.participants();
    const sorted = [...parts].sort((a, b) => a.slot - b.slot);
    const leftSlot = sorted.length >= 2 ? sorted[0].slot : 0;
    const side = panel === 'left' || panel === 'right' ? panel : slot === leftSlot ? 'left' : 'right';
    roundShots[n] = { ...(roundShots[n] || {}), [side]: url };
    renderThumbs(n);
    if (!isShooting) stripActions.classList.remove('hidden');
  }

  function handleRound({ round_id, shoot_at_ms, shots = 4, gap_ms = 4000, layout = 'solo' }) {
    if (!round_id || seenRounds.has(round_id)) return;
    seenRounds.add(round_id);

    // Clear previous timers
    activeCancels.forEach((c) => c());
    activeCancels = [];
    if (countdownTimer) clearInterval(countdownTimer);

    isShooting = true;
    nextShutterAt = shoot_at_ms;
    currentRoundId = round_id;
    roundLayout = layout;
    frozenSliceMode = sliceModeFor(layout);
    roundShots = Array.from({ length: shots }, () => null);
    currentPoses = posesFor(round_id, currentGrade, layout === 'pair');
    renderThumbs();
    stripActions.classList.add('hidden');

    btnShoot.disabled = true;
    btnShoot.textContent = `Get ready…`;
    poseStrip.textContent = currentPoses[0] || '';
    poseStrip.classList.remove('hidden');

    let lastBubbleVal = null;
    let activeShotIdx = 0;

    countdownTimer = setInterval(() => {
      if (destroyed) return;
      const now = serverNow();
      const target = shoot_at_ms + activeShotIdx * gap_ms;
      const secLeft = Math.ceil((target - now) / 1000);

      if (secLeft >= 1 && secLeft <= 3) {
        if (lastBubbleVal !== secLeft) {
          lastBubbleVal = secLeft;
          countdownBubble.textContent = String(secLeft);
          countdownBubble.classList.remove('hidden', 'tick');
          void countdownBubble.offsetWidth;
          countdownBubble.classList.add('tick');
        }
      } else {
        countdownBubble.classList.add('hidden');
        lastBubbleVal = null;
      }
    }, 60);

    for (let n = 0; n < shots; n++) {
      const t = shoot_at_ms + n * gap_ms;
      const cancel = fireAt(t, (late) => {
        if (destroyed) return;
        nextShutterAt = n + 1 < shots ? t + gap_ms : null;
        activeShotIdx = Math.min(n + 1, shots - 1);
        btnShoot.textContent = `Shot ${n + 1} of ${shots}`;
        countdownBubble.classList.add('hidden');

        if (n + 1 < shots && currentPoses[n + 1]) {
          poseStrip.textContent = currentPoses[n + 1];
        }

        if (late > -gap_ms && isCameraReady(videoEl)) {
          triggerFlash();
          const slice = sliceCache[frozenSliceMode] || sliceCache.center;
          const panel = layout === 'pair' ? frozenSliceMode : null;
          captureAndUpload({
            sessionConn: conn,
            video: videoEl,
            sceneSlice: slice,
            bgMean,
            grade: currentGrade,
            mood: currentMood,
            roundId: round_id,
            panel,
            n,
            onThumb: (idx, url) => {
              if (destroyed || currentRoundId !== round_id) return;
              if (panel) {
                roundShots[idx] = { ...(roundShots[idx] || {}), [panel]: url };
              } else {
                roundShots[idx] = { url };
              }
              renderThumbs(idx);
              if (!isShooting) stripActions.classList.remove('hidden');
            },
          });
        }

        if (n === shots - 1) {
          setTimeout(() => {
            if (destroyed || currentRoundId !== round_id) return;
            isShooting = false;
            if (countdownTimer) clearInterval(countdownTimer);
            countdownBubble.classList.add('hidden');
            poseStrip.classList.add('hidden');
            updateShootButton();
            if (roundShots.some(Boolean)) stripActions.classList.remove('hidden');
            updateDebugLine();
          }, 900);
        }
      });
      activeCancels.push(cancel);
    }
  }

  // Shoot button
  btnShoot.addEventListener('click', async () => {
    if (isShooting || startingRound || btnShoot.disabled) return;
    startingRound = true;
    btnShoot.disabled = true;
    try {
      const payload = await conn.startRound();
      if (!destroyed) handleRound(payload);
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.toLowerCase().includes('round already running')) {
        toast('Already shooting');
      } else {
        toast(msg || 'Could not start round', 'error');
      }
    } finally {
      startingRound = false;
      updateShootButton();
    }
  });

  // Save strip & gallery buttons
  btnSaveStrip.addEventListener('click', async () => {
    btnSaveStrip.disabled = true;
    btnSaveStrip.textContent = 'Building strip…';
    try {
      const blob = await buildStrip({
        layout: roundLayout || 'solo',
        rows: roundShots,
        prompt: currentPrompt,
        poses: currentPoses,
        fallbackLeft: sliceCache.left,
        fallbackRight: sliceCache.right,
      });
      await shareOrDownloadStrip(blob, `poboo-${cleanCode.toLowerCase()}.jpg`);
    } catch (e) {
      toast('Could not build strip', 'error');
    } finally {
      btnSaveStrip.disabled = false;
      btnSaveStrip.textContent = 'Save 4-cut strip';
    }
  });

  btnOpenGallery.addEventListener('click', () => {
    navigate(`/?s=${cleanCode}&view=gallery`);
  });

  // World Picker Bottom Sheet
  worldPill.addEventListener('click', () => {
    let selectedMood = 'golden';
    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    backdrop.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <h3 class="sheet-title">Choose a world</h3>
          <button id="close-world" class="chip" type="button">Close</button>
        </div>

        <input
          id="world-input"
          class="input"
          type="text"
          maxlength="200"
          placeholder="Place, era — e.g. Paris, 1920s"
          value="${esc(currentPrompt)}"
        />

        <div>
          <div class="label" style="margin-bottom:8px;">Light</div>
          <div id="mood-chips" class="chips-wrap">
            ${LIGHT_CHIPS.map(
              (c) =>
                `<button class="chip ${c.id === selectedMood ? 'active' : ''}" data-mood="${c.id}" type="button">${c.label}</button>`
            ).join('')}
          </div>
        </div>

        <div>
          <div class="label" style="margin-bottom:8px;">Presets</div>
          <div id="preset-chips" class="chips-wrap">
            ${PRESETS.map(
              (p, i) => `<button class="chip" data-preset="${i}" type="button">${esc(p.label)}</button>`
            ).join('')}
          </div>
        </div>

        <button id="btn-build-world" class="btn-primary" type="button">Build world</button>
      </div>
    `;

    if (activeSheet) activeSheet.remove();
    activeSheet = backdrop;
    document.body.appendChild(backdrop);

    const input = backdrop.querySelector('#world-input');
    const buildBtn = backdrop.querySelector('#btn-build-world');

    const close = () => {
      backdrop.remove();
      if (activeSheet === backdrop) activeSheet = null;
    };
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.querySelector('#close-world').addEventListener('click', close);

    backdrop.querySelectorAll('#mood-chips .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedMood = btn.dataset.mood;
        backdrop.querySelectorAll('#mood-chips .chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    async function submitWorld(promptVal, moodVal) {
      close();
      try {
        await requestScene({
          sessionConn: conn,
          prompt: promptVal,
          mood: moodVal,
          byName: myName,
        });
      } catch (e) {
        hideShimmer();
        toast(e?.message || "Couldn't build that world. Try a preset.", 'error');
      }
    }

    backdrop.querySelectorAll('#preset-chips .chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = PRESETS[Number(btn.dataset.preset)];
        submitWorld(preset.prompt, preset.mood);
      });
    });

    buildBtn.addEventListener('click', () => {
      const val = input.value.trim();
      if (val.length < 3) {
        toast('Type a place and era first', 'error');
        return;
      }
      submitWorld(val, selectedMood);
    });
  });

  // Invite Bottom Sheet
  btnInvite.addEventListener('click', async () => {
    const joinUrl = `${window.location.origin}/?s=${cleanCode}`;
    const backdrop = document.createElement('div');
    backdrop.className = 'sheet-backdrop';
    backdrop.innerHTML = `
      <div class="sheet">
        <div class="sheet-header">
          <h3 class="sheet-title">Invite to room</h3>
          <button id="close-invite" class="chip" type="button">Close</button>
        </div>
        <div class="qr-box">
          <canvas id="invite-qr"></canvas>
        </div>
        <div class="qr-code-big">${esc(cleanCode)}</div>
        <button id="btn-copy-link" class="btn-primary" type="button">Copy join link</button>
        <button id="btn-view-wall" class="btn-secondary" type="button">Open projector wall</button>
        <button id="btn-view-gallery" class="btn-secondary" type="button">Open gallery</button>
      </div>
    `;
    if (activeSheet) activeSheet.remove();
    activeSheet = backdrop;
    document.body.appendChild(backdrop);

    const qrCanvas = backdrop.querySelector('#invite-qr');
    QRCode.toCanvas(qrCanvas, joinUrl, { width: 240, margin: 1 }).catch(() => {});

    const close = () => {
      backdrop.remove();
      if (activeSheet === backdrop) activeSheet = null;
    };
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.querySelector('#close-invite').addEventListener('click', close);

    backdrop.querySelector('#btn-copy-link').addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: `Join PoBoo room ${cleanCode}`, url: joinUrl });
          return;
        } catch (e) {
          if (e?.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(joinUrl);
        toast('Join link copied', 'live');
      } catch {
        toast(joinUrl);
      }
    });

    backdrop.querySelector('#btn-view-wall').addEventListener('click', () => {
      close();
      navigate(`/?s=${cleanCode}&view=wall`);
    });

    backdrop.querySelector('#btn-view-gallery').addEventListener('click', () => {
      close();
      navigate(`/?s=${cleanCode}&view=gallery`);
    });
  });

  return () => {
    destroyed = true;
    if (activeSheet) {
      activeSheet.remove();
      activeSheet = null;
    }
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (countdownTimer) clearInterval(countdownTimer);
    activeCancels.forEach((c) => c());
    stopCamera();
    conn.destroy();
  };
}
