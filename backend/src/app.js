import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from './config/env.js';
import { RATE_LIMITS } from './constants/index.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { notFoundHandler } from './middlewares/notFoundHandler.js';
import { callerKey, rateLimiter } from './middlewares/rateLimiter.js';
import { requestId } from './middlewares/requestId.js';
import { requestLogger } from './middlewares/requestLogger.js';
import { securityHeaders } from './middlewares/securityHeaders.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { medicalRoutes } from './routes/medical.js';
import { operationRoutes } from './routes/operations.js';

export function createApp({ rateLimits, trustProxy = env.TRUST_PROXY ?? false } = {}) {
  const limits = { ...RATE_LIMITS, ...rateLimits };
  const app = express();
  app.disable('x-powered-by');
  // X-Forwarded-For is believed only from the configured reverse proxy; otherwise it could be spoofed
  // to dodge the per-address rate limits.
  app.set('trust proxy', trustProxy);

  app.use(requestId, requestLogger, securityHeaders);
  app.use('/health', healthRoutes());

  app.use('/v1', rateLimiter({ scope: 'api-address', ...limits.apiAddress }));
  app.use('/v1', rateLimiter({ scope: 'api', ...limits.api, keyOf: callerKey }));
  app.use(express.json({ limit: '100kb' }), cookieParser());
  app.use('/v1', authRoutes(limits));
  app.use('/v1', adminRoutes());
  app.use('/v1/medical', medicalRoutes());
  app.use('/v1', operationRoutes());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
