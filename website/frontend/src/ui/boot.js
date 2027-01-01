import '../styles/tailwind.css';
import { logout, restore, session } from '../session.js';
import { canOpen, homeFor } from '../utils/roles.js';
import { errorBox } from './components.js';
import { drawIcons } from './icons.js';

/** Restores the session, enforces which role may open the page and wires the header. */
export async function boot(path, start) {
  drawIcons();
  try {
    await restore();
  } catch (error) {
    document.querySelector('main').prepend(errorBox(error));
    return;
  }
  const { user } = session;
  if (!user || !canOpen(user.role, path)) {
    window.location.replace((user && homeFor(user.role)) || '/');
    return;
  }
  document.getElementById('user-name').textContent = user.fullName;
  const home = document.getElementById('home-link');
  if (home && user.role === 'tenant_admin') home.classList.remove('hidden');
  document.getElementById('sign-out').addEventListener('click', async () => {
    try {
      await logout();
      window.location.replace('/');
    } catch (error) {
      window.alert(`Could not sign out: ${error.message}`);
    }
  });
  start(user);
}
