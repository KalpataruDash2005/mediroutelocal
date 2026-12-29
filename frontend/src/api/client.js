import { ApiError } from './errors.js';

// The access token lives only in this module's memory; the refresh token is an HttpOnly cookie.
let accessToken = null;
let refreshPromise = null;
let onSessionLost = () => {};

export const TIMEOUT_MS = 10_000;

export function setSession(session) {
  accessToken = session ? session.accessToken : null;
}

export function setSessionLostHandler(handler) {
  onSessionLost = handler;
}

async function send(path, { method = 'GET', body, headers = {}, timeout = TIMEOUT_MS } = {}) {
  const init = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (accessToken) init.headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  init.signal = AbortSignal.timeout(timeout);
  let response;
  let payload;
  try {
    response = await fetch(path, init);
    payload = await response.json().catch((error) => {
      if (init.signal.aborted) throw error;
      return null;
    });
  } catch {
    const message = !init.signal.aborted
      ? 'Cannot reach the server.'
      : method === 'GET'
        ? 'The server did not answer in time.'
        : 'The server did not answer in time. Check whether it was saved before repeating.';
    throw new ApiError({ code: 'NETWORK', message }, 0);
  }
  if (!response.ok || !payload?.success) {
    throw ApiError.fromResponse(payload, response.status);
  }
  return payload.data;
}

async function rotate() {
  const session = await send('/v1/auth/refresh', { method: 'POST' });
  setSession(session);
  return session;
}

/**
 * Single-flight refresh. Refresh tokens rotate and reuse revokes the session, so concurrent
 * calls share one promise and, where supported, a Web Lock serialises across browser tabs.
 */
export function refreshSession() {
  if (!refreshPromise) {
    const run = navigator.locks ? () => navigator.locks.request('mr-refresh', rotate) : rotate;
    refreshPromise = run().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function api(path, options) {
  const tokenUsed = accessToken;
  try {
    return await send(path, options);
  } catch (error) {
    if (error.status !== 401 || path.startsWith('/v1/auth/')) throw error;
    // Another request may already have refreshed while this one was in flight.
    if (tokenUsed === accessToken) {
      try {
        await refreshSession();
      } catch (refreshError) {
        if (refreshError.status === 401) {
          setSession(null);
          onSessionLost();
        }
        throw refreshError;
      }
    }
    return send(path, options);
  }
}

export const get = (path) => api(path);
export const post = (path, body, headers, timeout) =>
  api(path, { method: 'POST', body, headers, timeout });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const patch = (path, body) => api(path, { method: 'PATCH', body });
