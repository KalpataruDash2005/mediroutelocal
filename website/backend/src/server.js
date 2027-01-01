import { createApp } from './app.js';
import { env } from './config/env.js';
import { closePostgres } from './config/database/postgres.js';
import { closeRedis, connectRedis } from './config/database/redis.js';
import { startTrafficJob } from './jobs/traffic.js';
import { logger } from './utils/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

if (!(await connectRedis())) logger.warn('redis unavailable at start-up; running degraded');

const server = createApp().listen(env.PORT, (error) => {
  if (error) {
    logger.error('could not listen', { error: error.message });
    process.exit(1);
  }
  logger.info('listening', { port: env.PORT });
});
const stopTraffic = startTrafficJob();

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('shutting down', { signal });
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  await new Promise((resolve) => server.close(resolve));
  stopTraffic();
  await Promise.allSettled([closeRedis(), closePostgres()]);
  // No process.exit(): the event loop drains by itself; the timer above covers a stuck handle.
  process.exitCode = 0;
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
