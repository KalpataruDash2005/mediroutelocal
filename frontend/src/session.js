import { post, refreshSession, setSession, setSessionLostHandler } from './api/client.js';

export const session = { user: null };

function set(value) {
  setSession(value);
  session.user = value?.user ?? null;
}

setSessionLostHandler(() => window.location.replace('/'));

/** Restores a session from the refresh cookie. Throws for outages, not for "signed out". */
export async function restore() {
  try {
    set(await refreshSession());
  } catch (error) {
    if (error.status !== 401) throw error;
    set(null);
  }
}

export const login = async (body) => set(await post('/v1/auth/login', body));
export const acceptInvite = async (body) => set(await post('/v1/auth/accept-invite', body));

export async function logout() {
  // If the server cannot be reached the cookie survives, so the error is shown instead.
  await post('/v1/auth/logout');
  set(null);
}
