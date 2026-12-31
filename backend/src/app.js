import express from 'express';
import { env } from './config/env.js';
import { RATE_LIMITS } from './constants/index.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { notFoundHandler } from './middlewares/notFoundHandler.js';
import { requestId } from './middlewares/requestId.js';
import { requestLogger } from './middlewares/requestLogger.js';
import { securityHeaders } from './middlewares/securityHeaders.js';
import { parseCookies } from './middlewares/cookies.js';
import { authRoutes } from './routes/auth.js';
import { driverRoutes } from './routes/driver.js';
import { fleetRoutes } from './routes/fleet.js';
import { healthRoutes } from './routes/health.js';
import { navigationRoutes } from './routes/navigation.js';
import { testCenterRoutes } from './routes/testCenter.js';

export function createApp({ rateLimits, trustProxy = env.TRUST_PROXY ?? false } = {}) {
  const limits = { ...RATE_LIMITS, ...rateLimits };
  const app = express();
  app.disable('x-powered-by');
  // X-Forwarded-For is believed only from the configured reverse proxy; otherwise it could be spoofed
  // to dodge the per-address rate limits.
  app.set('trust proxy', trustProxy);

  app.use(requestId, requestLogger, securityHeaders, parseCookies);
  app.use('/health', healthRoutes());
  app.use('/v1', authRoutes(limits));
  app.use('/v1/fleet', fleetRoutes());
  app.use('/v1/driver', driverRoutes());
  app.use('/v1/nav', navigationRoutes(limits));
  app.use('/v1/test-center', testCenterRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
