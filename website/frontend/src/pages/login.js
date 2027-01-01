import '../styles/tailwind.css';
import { acceptInvite, login, restore, session } from '../session.js';
import { showMessage } from '../ui/components.js';
import { byteLength } from '../utils/format.js';
import { homeFor } from '../utils/roles.js';

const signIn = document.getElementById('sign-in');
const invite = document.getElementById('invite');
const toggle = document.getElementById('toggle');
const message = document.getElementById('message');

function showInvite(visible) {
  signIn.classList.toggle('hidden', visible);
  invite.classList.toggle('hidden', !visible);
  invite.classList.toggle('flex', visible);
  document.getElementById('title').textContent = visible
    ? 'Set your password'
    : 'Sign in to MediRoute';
  toggle.textContent = visible ? 'Back to sign in' : 'I have an invite token';
  message.classList.add('hidden');
}

function enter() {
  const home = homeFor(session.user.role);
  if (home) window.location.replace(home);
  else showMessage(message, 'Your role has no screen in this application.', 'bad');
}

function submit(form, action) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const trigger = form.querySelector('button');
    trigger.disabled = true;
    message.classList.add('hidden');
    try {
      await action(Object.fromEntries(new FormData(form)));
      enter();
    } catch (error) {
      showMessage(message, error.message, 'bad');
    } finally {
      trigger.disabled = false;
    }
  });
}

submit(signIn, login);
submit(invite, async ({ token, password }) => {
  if (byteLength(password) > 72) throw new Error('Password must be at most 72 bytes.');
  await acceptInvite({ token: token.trim(), password });
});
toggle.addEventListener('click', () => showInvite(invite.classList.contains('hidden')));

// The invite link carries the token in the fragment, which is never sent to a server.
function takeInvite() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('invite');
  if (!token) return false;
  window.history.replaceState(null, '', window.location.pathname);
  showInvite(true);
  invite.elements.token.value = token;
  return true;
}

// Opening a link in a tab that already shows this page only changes the fragment.
window.addEventListener('hashchange', takeInvite);
if (!takeInvite()) {
  restore()
    .then(() => session.user && enter())
    .catch((error) => showMessage(message, error.message, 'bad'));
}
