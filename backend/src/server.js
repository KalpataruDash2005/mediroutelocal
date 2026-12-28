import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeMongo, pingMongo } from './config/database/mongodb.js';
import { closePostgres } from './config/database/postgres.js';
import { closeRedis, connectRedis } from './config/database/redis.js';
import { startJobs } from './jobs/index.js';
import { logger } from './utils/logger.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

if (!(await connectRedis())) logger.warn('redis unavailable at start-up; running degraded');
pingMongo().then((up) => {
  if (!up) logger.warn('mongodb unavailable at start-up; running degraded');
});

const server = createApp().listen(env.PORT, (error) => {
  if (error) {
    logger.error('could not listen', { error: error.message });
    process.exit(1);
  }
  logger.info('listening', { port: env.PORT });
});
const stopJobs = startJobs();

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info('shutting down', { signal });
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  await new Promise((resolve) => server.close(resolve));
  await stopJobs();
  await Promise.allSettled([closeRedis(), closeMongo(), closePostgres()]);
  // No process.exit(): the event loop drains by itself; the timer above covers a stuck handle.
  process.exitCode = 0;
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
