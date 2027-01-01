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
  REDIS_URL: z.string().min(1),
  // Address(es) of the reverse proxy whose X-Forwarded-For is believed. Unset: none.
  TRUST_PROXY: z.string().min(1).optional(),
  // Valhalla server for the routing API.
  VALHALLA_URL: z.url().default('http://localhost:8002'),
  // Valhalla's live-speed file. Unset: routes use normal road speeds only.
  TRAFFIC_TAR_PATH: z.string().min(1).optional(),
  // Different trips that must report a road before its live speed is used.
  TRAFFIC_MIN_VEHICLES: positiveInt(2),
  // Hospital list exported from OpenStreetMap by scripts/prepare-routing.ps1.
  HOSPITALS_PATH: z
    .string()
    .min(1)
    .default(fileURLToPath(new URL('../../../routing-data/valhalla/hospitals.geojsonseq', import.meta.url))),
  // Optional TomTom API key for pan-India real-time traffic flow & incidents.
  TOMTOM_API_KEY: z.string().min(1).optional(),
  // Auth / JWT settings (with dev/test defaults; set JWT_SECRET in production)
  JWT_SECRET: z.string().min(16).default('mediroute-dev-jwt-secret-change-in-prod-32chars'),
  JWT_ISSUER: z.string().min(1).default('mediroute-api'),
  JWT_AUDIENCE: z.string().min(1).default('mediroute-web'),
  ACCESS_TOKEN_TTL_SECONDS: positiveInt(3600),
  REFRESH_TOKEN_TTL_DAYS: positiveInt(7),
  COOKIE_SECURE: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(false),
  CORS_ORIGIN: z.string().default('http://localhost:8081,http://localhost:5173,http://127.0.0.1:8081,http://127.0.0.1:5173'),
  SESSION_MAX_HOURS: positiveInt(24),
  DEV_AUTH_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});

// Empty strings (e.g. `VAR=` in .env or compose) count as unset.
const provided = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
const parsed = schema.safeParse(provided);

if (!parsed.success) {
  // Report variable names and rules only, never values.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid environment configuration: ${problems.join('; ')}`);
}

const data = {
  ...parsed.data,
  // Temporary dev-only role selector is enabled in non-production unless explicitly disabled.
  DEV_AUTH_ENABLED: parsed.data.DEV_AUTH_ENABLED ?? parsed.data.NODE_ENV !== 'production',
};

export const env = Object.freeze(data);
