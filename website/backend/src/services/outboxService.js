import { pingMongo } from '../config/database/mongodb.js';
import { outbox } from '../repositories/postgres/index.js';
import { optimizationRunDocuments } from '../repositories/mongodb/index.js';
import { OUTBOX_DEAD_COOLDOWN_SECONDS, OUTBOX_MAX_ATTEMPTS, RUN_RECORDED_EVENT } from '../constants/index.js';
import { logger } from '../utils/logger.js';

/**
 * Delivers due outbox events to MongoDB. The upsert is idempotent by runId; failures back off and the
 * event is marked dead after OUTBOX_MAX_ATTEMPTS. Returns how many were delivered. While MongoDB is
 * unreachable nothing is claimed, so an outage does not use up the attempts.
 */
export async function dispatchOutbox({
  writeDocument = optimizationRunDocuments.upsertRunDocument,
  limit = 20,
} = {}) {
  if (writeDocument === optimizationRunDocuments.upsertRunDocument && !(await pingMongo())) return 0;
  const events = await outbox.claimDueOutboxEvents({ limit });
  let delivered = 0;
  for (const event of events) {
    try {
      if (event.eventType !== RUN_RECORDED_EVENT) throw new Error(`unknown event type ${event.eventType}`);
      await writeDocument({ ...event.payload, tenantId: event.tenantId });
      await outbox.markOutboxEventDone(event.tenantId, event.id);
      delivered += 1;
    } catch (error) {
      logger.warn('outbox delivery failed', {
        eventId: event.id,
        attempts: event.attempts,
        error: error.message,
      });
      const failed = await outbox.markOutboxEventFailed(event.tenantId, event.id, error.message, {
        maxAttempts: OUTBOX_MAX_ATTEMPTS,
      });
      if (failed?.status === 'dead') {
        logger.warn('outbox event is dead; it will be retried after the cool-off', { eventId: event.id });
      }
    }
  }
  return delivered;
}

/** Nothing is lost for good: dead events are retried once MongoDB is reachable again. */
export async function requeueDeadEvents() {
  if (!(await pingMongo())) return 0;
  const events = await outbox.requeueDeadOutboxEvents({ cooldownSeconds: OUTBOX_DEAD_COOLDOWN_SECONDS });
  if (events.length) logger.warn('requeued dead outbox events', { count: events.length });
  return events.length;
}
