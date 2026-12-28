import { env } from '../config/env.js';
import { REFRESH_COOKIE, REFRESH_COOKIE_PATH } from '../constants/index.js';
import * as authService from '../services/authService.js';
import { ok } from '../utils/respond.js';

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: env.COOKIE_SECURE,
  path: REFRESH_COOKIE_PATH,
});

function sendSession(res, { refreshToken, session }, status) {
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieOptions(), maxAge: authService.refreshTtlMs });
  ok(res, session, status);
}

export async function register(req, res) {
  sendSession(res, await authService.registerTenant(req.validated.body, req.id), 201);
}

export async function login(req, res) {
  sendSession(res, await authService.login(req.validated.body, { requestId: req.id, ip: req.ip }));
}

export async function refresh(req, res) {
  sendSession(res, await authService.refresh(req.cookies?.[REFRESH_COOKIE], req.id));
}

export async function logout(req, res) {
  await authService.logout(
    {
      refreshToken: req.cookies?.[REFRESH_COOKIE],
      accessToken: req.get('authorization')?.replace(/^Bearer /, ''),
    },
    req.id,
  );
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  ok(res, { loggedOut: true });
}

export async function acceptInvite(req, res) {
  sendSession(res, await authService.acceptInvite(req.validated.body, req.id));
}

export async function me(req, res) {
  ok(res, await authService.getMe(req.context));
}
