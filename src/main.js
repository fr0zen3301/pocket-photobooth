import { mount as mountHome } from './views/home.js';
import { mount as mountParticipant } from './views/participant.js';
import { mount as mountWall } from './views/wall.js';
import { mount as mountGallery } from './views/gallery.js';
import { parseRoomCode, ROOM_CODE_ERROR } from './room-code.js';

const root = document.getElementById('app');
let currentCleanup = null;

function createToastHost() {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-host';
    document.body.appendChild(host);
  }
  return host;
}

export function toast(message, kind = 'default', duration = 2600) {
  const host = createToastHost();
  const el = document.createElement('div');
  el.className = `toast ${kind === 'live' ? 'toast-live' : kind === 'error' ? 'toast-error' : ''}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

export function navigate(url) {
  window.history.pushState({}, '', url);
  render();
}

async function render() {
  if (typeof currentCleanup === 'function') {
    try {
      currentCleanup();
    } catch (e) {
      console.warn('cleanup error', e);
    }
    currentCleanup = null;
  }

  root.innerHTML = '';
  const params = new URLSearchParams(window.location.search);
  const rawCode = params.get('s');
  const code = parseRoomCode(rawCode ?? '');
  const view = (params.get('view') || '').trim().toLowerCase();

  const ctx = { code, view, navigate, toast };

  if (!code) {
    currentCleanup = await mountHome(root, {
      ...ctx,
      joinError: rawCode === null ? '' : ROOM_CODE_ERROR,
    });
  } else if (view === 'wall') {
    currentCleanup = await mountWall(root, ctx);
  } else if (view === 'gallery') {
    currentCleanup = await mountGallery(root, ctx);
  } else {
    currentCleanup = await mountParticipant(root, ctx);
  }
}

window.addEventListener('popstate', render);
render();
