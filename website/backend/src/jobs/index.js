// Background maintenance: outbox delivery and pending-request expiry. BullMQ schedules the work; a
// timer runs it directly while Redis is unavailable, so neither depends on Redis being up.
import { Queue, Worker } from 'bullmq';
import { createBullConnection, getRedis } from '../config/database/redis.js';
import { expireDueRequests } from '../services/expiryService.js';
import { dispatchOutbox, requeueDeadEvents } from '../services/outboxService.js';
import { logger } from '../utils/logger.js';

const QUEUE = 'mediroute-maintenance';
const SCHEDULES = { 'dispatch-outbox': 5_000, 'expire-requests': 30_000, 'requeue-dead': 60_000 };
const FALLBACK_INTERVAL_MS = 15_000;

const TASKS = {
  'dispatch-outbox': () => dispatchOutbox(),
  'expire-requests': () => expireDueRequests(),
  'requeue-dead': () => requeueDeadEvents(),
};

export function startJobs() {
  const connections = [createBullConnection(), createBullConnection({ worker: true })];
  const queue = new Queue(QUEUE, { connection: connections[0] });
  const worker = new Worker(QUEUE, (job) => TASKS[job.name](), { connection: connections[1] });
  let scheduled = false;
  queue.on('error', () => {}); // the connection observer already reports outages
  worker.on('error', () => {});
  worker.on('failed', (job, error) => logger.warn('job failed', { job: job?.name, error: error.message }));

  async function schedule() {
    for (const [name, every] of Object.entries(SCHEDULES)) {
      await queue.upsertJobScheduler(
        name,
        { every },
        { name, opts: { removeOnComplete: true, removeOnFail: true } },
      );
    }
    scheduled = true;
  }

  async function tick() {
    if (getRedis().status === 'ready') {
      if (!scheduled) await schedule();
      return;
    }
    scheduled = false;
    // Independent: a slow document store must not delay request expiry.
    await Promise.all(Object.values(TASKS).map((task) => task()));
  }

  let running = null;
  const run = () => {
    running ??= tick()
      .catch((error) => logger.warn('maintenance failed', { error: error.message }))
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(run, FALLBACK_INTERVAL_MS);
  run();

  return async function stopJobs() {
    clearInterval(timer);
    await running;
    const connected = connections.every((c) => c.status === 'ready');
    // Without Redis, BullMQ's close never settles; bound the wait and drop the connections.
    const closing = Promise.allSettled([worker.close(!connected), queue.close()]);
    await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, connected ? 5000 : 500))]);
    for (const connection of connections) connection.disconnect();
  };
}
