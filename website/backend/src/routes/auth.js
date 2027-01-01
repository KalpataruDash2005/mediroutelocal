import express, { Router } from 'express';
import * as controller from '../controllers/authController.js';
import { originCheck } from '../middlewares/originCheck.js';
import { rateLimiter } from '../middlewares/rateLimiter.js';
import { validateRequest } from '../middlewares/validateRequest.js';
import * as schemas from '../validators/auth.js';
import { guard } from './guard.js';

export function authRoutes(limits) {
  const router = Router();
  router.use(express.json({ limit: '16kb' }));
  const strict = rateLimiter({ scope: 'auth', ...limits.auth });
  const refreshLimit = rateLimiter({ scope: 'refresh', ...limits.refresh });

  router.post('/tenants', strict, originCheck, validateRequest(schemas.register), controller.register);
  router.post('/auth/register', strict, originCheck, validateRequest(schemas.registerUser), controller.registerUser);
  router.post('/auth/login', strict, originCheck, validateRequest(schemas.login), controller.login);
  router.post('/auth/refresh', refreshLimit, originCheck, validateRequest(), controller.refresh);
  router.post('/auth/logout', refreshLimit, originCheck, validateRequest(), controller.logout);
  router.post(
    '/auth/accept-invite',
    strict,
    originCheck,
    validateRequest(schemas.acceptInvite),
    controller.acceptInvite,
  );
  router.get('/auth/dev-accounts', controller.devAccounts);
  router.post('/auth/dev-login', originCheck, controller.devLogin);
  router.get('/me', guard(), controller.me);
  return router;
}
