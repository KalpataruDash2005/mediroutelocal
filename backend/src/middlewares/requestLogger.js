import { logger } from '../utils/logger.js';

export function requestLogger(req, res, next) {
  const started = process.hrtime.bigint();
  const { ip } = req; // read now: the socket may be gone at 'finish'
  res.on('finish', () => {
    logger.info('request', {
      requestId: req.id,
      ip,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      durationMs: Math.round(Number(process.hrtime.bigint() - started) / 1e6),
      userId: req.auth?.userId,
      tenantId: req.auth?.tenantId,
    });
  });
  next();
}
