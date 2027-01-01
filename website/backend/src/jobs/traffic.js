import * as traffic from '../services/nav/trafficService.js';
import { logger } from '../utils/logger.js';

const INTERVAL_MS = 30_000;

export function startTrafficJob() {
  const warn = (error) => logger.warn('traffic update failed', { error: error.message });
  traffic.reset().catch(warn);
  const timer = setInterval(() => traffic.sweep().catch(warn), INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
