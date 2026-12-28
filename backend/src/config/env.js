import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Local runs read the repo-root .env; containers pass real environment variables.
// Variables already present in the environment are not overridden.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const positiveInt = (fallback) => z.coerce.number().int().positive().default(fallback);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: positiveInt(4000),
  DATABASE_URL: z.url(),
  MONGODB_URL: z.string().min(1),
  MONGODB_DB: z.string().min(1).default('mediroute'),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('mediroute-api'),
  JWT_AUDIENCE: z.string().min(1).default('mediroute-web'),
  ACCESS_TOKEN_TTL_SECONDS: positiveInt(900),
  REFRESH_TOKEN_TTL_DAYS: positiveInt(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:8080'),
  OPTIMIZATION_URL: z.url().default('http://localhost:8000'),
  OPTIMIZATION_TOKEN: z.string().min(16, 'must be at least 16 characters'),
  // Address(es) of the reverse proxy whose X-Forwarded-For is believed. Unset: none.
  TRUST_PROXY: z.string().min(1).optional(),
  // OSRM-compatible road routing server; `off` uses straight lines only.
  ROUTING_URL: z.union([z.literal('off'), z.url()]).default('https://router.project-osrm.org'),
  SESSION_MAX_HOURS: positiveInt(24),
  STATUS_FRESHNESS_MINUTES: positiveInt(30),
  RECEIVING_REQUEST_TTL_MINUTES: positiveInt(15),
  SEED_PASSWORD: z.string().min(10, 'must be at least 10 characters').optional(),
});

// Empty strings (e.g. `VAR=` in .env or compose) count as unset.
const provided = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
const parsed = schema.safeParse(provided);

if (!parsed.success) {
  // Report variable names and rules only, never values.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid environment configuration: ${problems.join('; ')}`);
}

export const env = Object.freeze(parsed.data);
