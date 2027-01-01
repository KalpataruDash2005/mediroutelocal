import { readiness } from '../services/healthService.js';

export function live(_req, res) {
  res.json({ status: 'ok' });
}

export async function ready(_req, res) {
  const report = await readiness();
  res.status(report.status === 'unavailable' ? 503 : 200).json(report);
}
