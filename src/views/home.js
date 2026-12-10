import { createSession } from '../session.js';
import { supabase, ensureSignedIn } from '../supabase.js';

const NAME_KEY = 'poboo_name';

export function mount(root, { navigate, toast }) {
  const savedName = localStorage.getItem(NAME_KEY) || '';

  root.innerHTML = `
    <main class="home-shell">
      <section class="home-brand">
        <span class="home-badge"><span class="dot-live"></span> PoBoo · Pocket Photobooth</span>
        <h1 class="home-title">Same Second</h1>
        <p class="home-sub">Type any place in history. You and someone anywhere on Earth will be standing in it together, in the same second.</p>
      </section>

      <section class="card">
        <label class="label" for="home-name">Your name (optional)</label>
        <input id="home-name" class="input" type="text" maxlength="24" placeholder="e.g. Mina" value="${savedName.replace(/"/g, '&quot;')}" />

        <div class="home-actions">
          <button id="btn-create" class="btn-primary" type="button">Create session</button>
          <button id="btn-create-wall" class="btn-secondary" type="button">Create projector wall</button>
        </div>
        <div id="create-error" class="error-text hidden"></div>
      </section>

      <div class="divider">or join a room</div>

      <form id="join-form" class="card">
        <label class="label" for="join-code">4-letter room code</label>
        <div class="code-row">
          <input
            id="join-code"
            class="input code-input"
            type="text"
            maxlength="4"
            autocapitalize="characters"
            autocomplete="off"
            spellcheck="false"
            placeholder="KIMC"
          />
        </div>
        <button id="btn-join" class="btn-secondary" type="submit">Join with code</button>
        <div id="join-error" class="error-text hidden"></div>
      </form>
    </main>
  `;

  const nameInput = root.querySelector('#home-name');
  const createBtn = root.querySelector('#btn-create');
  const wallBtn = root.querySelector('#btn-create-wall');
  const createErr = root.querySelector('#create-error');
  const joinForm = root.querySelector('#join-form');
  const codeInput = root.querySelector('#join-code');
  const joinBtn = root.querySelector('#btn-join');
  const joinErr = root.querySelector('#join-error');

  nameInput.addEventListener('input', () => {
    localStorage.setItem(NAME_KEY, nameInput.value.trim().slice(0, 24));
  });

  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 4);
  });

  async function handleCreate(asWall) {
    createErr.classList.add('hidden');
    createBtn.disabled = true;
    wallBtn.disabled = true;
    try {
      const name = nameInput.value.trim();
      if (name) localStorage.setItem(NAME_KEY, name);
      const { session } = await createSession({ joinAsParticipant: !asWall, name });
      const url = asWall ? `/?s=${session.code}&view=wall` : `/?s=${session.code}`;
      navigate(url);
    } catch (e) {
      console.error(e);
      createErr.textContent = e?.message || 'Could not create session. Check backend setup.';
      createErr.classList.remove('hidden');
      toast('Could not create session', 'error');
    } finally {
      createBtn.disabled = false;
      wallBtn.disabled = false;
    }
  }

  createBtn.addEventListener('click', () => handleCreate(false));
  wallBtn.addEventListener('click', () => handleCreate(true));

  joinForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    joinErr.classList.add('hidden');
    const code = codeInput.value.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) {
      joinErr.textContent = 'Enter a 4-letter room code (A–Z).';
      joinErr.classList.remove('hidden');
      return;
    }
    joinBtn.disabled = true;
    try {
      const name = nameInput.value.trim();
      if (name) localStorage.setItem(NAME_KEY, name);
      await ensureSignedIn();
      const { data, error } = await supabase
        .from('sessions')
        .select('code')
        .eq('code', code)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        joinErr.textContent = 'No room with that code.';
        joinErr.classList.remove('hidden');
        return;
      }
      navigate(`/?s=${code}`);
    } catch (e) {
      console.error(e);
      joinErr.textContent = e?.message || 'Could not join room.';
      joinErr.classList.remove('hidden');
    } finally {
      joinBtn.disabled = false;
    }
  });

  return () => {};
}
