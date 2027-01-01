// MediRoute API client supporting JWT Bearer authentication (RBAC) and legacy X-API-Key.
const TIMEOUT_MS = 10_000;

export class ApiError extends Error {
  constructor(message, status, code = null) {
    super(message);
    this.status = status; // 0: the server was not reached
    this.code = code;
  }
}

export function createClient({ getToken = () => '', getKey = () => '', prefix = '/v1/nav' } = {}) {
  return async function api(method, path, body) {
    const headers = {};
    const token = getToken();
    const key = getKey();
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (key) headers['X-API-Key'] = key;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let response;
    let payload;
    try {
      response = await fetch(`${prefix}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      payload = await response.json();
    } catch {
      throw new ApiError('Cannot reach the server.', response?.status ?? 0);
    }
    if (!response.ok) {
      throw new ApiError(
        payload?.error?.message ?? 'The request failed.',
        response.status,
        payload?.error?.code ?? null,
      );
    }
    return payload.data;
  };
}

export function createApi(getKey, getToken = () => '') {
  return createClient({ getKey, getToken, prefix: '/v1/nav' });
}
