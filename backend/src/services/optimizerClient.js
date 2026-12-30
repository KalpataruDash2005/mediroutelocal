import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

const availability = z.object({
  state: z.enum(['fresh', 'stale', 'unknown']),
  status: z.string(),
  reportedAt: z.string().nullable(),
  source: z.string().nullable(),
});
const responseSchema = z.object({
  status: z.enum(['feasible', 'infeasible']),
  message: z.string(),
  isSimulated: z.boolean(),
  objective: z.enum(['eta', 'distance']),
  routeProvider: z.object({ name: z.string(), type: z.string(), description: z.string() }),
  assumptions: z.array(z.string()),
  ranked: z.array(
    z.object({
      facilityId: z.string(),
      name: z.string(),
      rank: z.number(),
      distanceKm: z.number().nonnegative(),
      etaMinutes: z.number().nonnegative(),
      availability,
      receivingStatus: z.string(),
      explanation: z.array(z.string()),
    }),
  ),
  excluded: z.array(
    z.object({
      facilityId: z.string(),
      name: z.string(),
      reasons: z.array(z.object({ code: z.string(), message: z.string() })),
    }),
  ),
});

export async function evaluate(request, { timeoutMs = 8000 } = {}) {
  try {
    const response = await fetch(new URL('/v1/medical/evaluate', env.OPTIMIZATION_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Token': env.OPTIMIZATION_TOKEN },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`optimizer responded ${response.status}`);
    return responseSchema.parse(await response.json());
  } catch (error) {
    logger.warn('optimizer call failed', { requestId: request.requestId, error: error.message });
    throw new AppError(
      'OPTIMIZER_UNAVAILABLE',
      'Recommendations are temporarily unavailable. Receiving requests and confirmation still work.',
    );
  }
}

export async function ping() {
  try {
    const response = await fetch(new URL('/health', env.OPTIMIZATION_URL), {
      signal: AbortSignal.timeout(1000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
