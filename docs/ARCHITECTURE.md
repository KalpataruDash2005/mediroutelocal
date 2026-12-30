# Architecture

Modular monolith (Express, MVC + services + repositories) with a separately deployed Python optimization service.

```
Browser (vanilla JS SPA)
   | same origin, /v1
nginx (frontend container) -> Express backend ---- HTTP JSON + internal token ----> FastAPI optimization service
                                  |  |  |                                          (stateless, no database)
                         PostgreSQL MongoDB Redis
```

## Responsibilities
- **Express**: authentication, authorization, tenancy, workflow, safety rules, audit. It re-checks hard
  constraints itself before receiving requests and destination confirmation; it never relies on the
  optimizer for a safety rule.
- **Optimization service**: computation only. Vertical-neutral core (`app/core`: constraints, routing
  provider adapter, scoring, solver) plus a medical adapter (`app/services/medical`). It makes no
  clinical or dispatch decision and receives no patient data.
- **Frontend**: presentation only.

## Backend layout
```
backend/src/
  config/            env.js, database/{postgres,mongodb,redis}.js, migrate.js
  models/            data definitions (constants of each entity, Mongo validators)
  repositories/      postgres/  mongodb/  redis/
  services/          business logic
  controllers/       thin HTTP handlers
  routes/  middlewares/  validators/  utils/  constants/  jobs/
  app.js  server.js
backend/migrations/  NNN_name.sql
backend/scripts/     seed.js
```
Rule: controllers never query databases; only repositories hold queries.

## Ports
| Service | Container | Host |
|---|---|---|
| frontend | 80 | 8080 |
| backend | 4000 | 4000 |
| optimization | 8000 | 8000 |
| postgres | 5432 | 55432 |
| mongodb | 27017 | 57017 |
| redis | 6379 | 56379 |

## Environment variables
`NODE_ENV, PORT, DATABASE_URL, MONGODB_URL, MONGODB_DB, REDIS_URL, JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE,
ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS, BCRYPT_ROUNDS, COOKIE_SECURE, CORS_ORIGIN,
OPTIMIZATION_URL, OPTIMIZATION_TOKEN, STATUS_FRESHNESS_MINUTES, RECEIVING_REQUEST_TTL_MINUTES,
SEED_PASSWORD, VITE_MAP_TILE_URL`. No secret has a default in source code.

## Failure behaviour
| Down | Behaviour |
|---|---|
| Optimization service | recommendations 503; workflow continues (D16) |
| Redis | rate limiter falls back to in-process memory; caches bypassed; jobs resume on reconnect |
| MongoDB | workflow continues; outbox retries documents; facility profile endpoints 503 |
| PostgreSQL | service not ready; requests fail |
