# MediRoute — Phase 0 Baseline Audit

**Audit date:** 2026-12-29  
**Scope:** Vadodara district, Gujarat · zero-cost local development · existing Android phone GPS · prototype only (not clinically approved).

---

## 1. Existing Architecture

MediRoute is a multi-service emergency-routing prototype with strict tenant isolation and human-in-the-loop destination confirmation:

| Component | Stack & Entry Point | Role |
| --- | --- | --- |
| **Frontend** (`frontend/`) | Vanilla ES Modules, Vite 8 (dev), Tailwind CSS 3, Leaflet 1.9.4, Lucide; served by Nginx in Docker (`frontend/Dockerfile`, `frontend/nginx.conf`) | Multi-page app (`index.html`, `paramedic.html`, `driver.html`, `superadmin.html`) proxying `/v1/` and `/health/` to backend |
| **Backend API** (`backend/`) | Node.js >=22 (`"type": "module"`), Express 5, Zod 4, JWT (`jsonwebtoken`), `bcrypt`, `pg`, `mongodb`, `ioredis`, `bullmq` (`backend/src/server.js`, `backend/src/app.js`) | System of record, RBAC + tenant isolation, OSRM routing adapter, optimizer client, outbox/maintenance jobs |
| **Optimization Service** (`optimization-service/`) | Python 3.12 (PEP 695 syntax), FastAPI, Pydantic 2, OR-Tools `cp_model` (`optimization-service/app/main.py`) | Hard-constraint filtering and lexicographic CP-SAT ranking (`POST /v1/medical/evaluate`, `POST /v1/simulate`) |
| **Road Router** (`routing` service) | Self-hosted OSRM v5.27.1 (`ghcr.io/project-osrm/osrm-backend:v5.27.1`) using `./routing-data/gujarat.osrm` built by `scripts/prepare-routing.ps1` | Traffic-unaware road distance/duration matrix (`/table/v1/driving`) and turn-by-turn geometry (`/route/v1/driving`) |
| **Data Stores** | PostgreSQL 16, MongoDB 7, Redis 7 | Postgres = authoritative transactional records; Mongo = facility profiles & optimization run docs (via outbox); Redis = 30s facility cache, 10m OSRM route cache, rate limits, BullMQ |

---

## 2. Existing Features That Work (Verified in Source)

- **Authentication & Tenant Isolation**: Email/password login with 5-attempt lockout, single-flight HttpOnly refresh token rotation with reuse detection and `SESSION_MAX_HOURS` cap, invite acceptance (`#invite=` hash), CSRF `Origin` check, and composite `(tenant_id, id)` Postgres foreign keys.
- **Paramedic Dispatch & Incident Lifecycle**: Create incident with pickup coordinates and `Idempotency-Key`, assign/reassign ambulance, set required capabilities, record arrival, handover, or cancellation with reason, and inspect audit timeline.
- **Hospital Ranking & Recommendations**: Backend enriches up to 500 active facilities with OSRM road figures (batched by 99, falling back to straight-line if OSRM is `off` or fails), calls the Python optimizer, re-verifies hard constraints in `eligibilityProblems()`, and persists `optimization_runs` + `outbox_events` + `audit_events`.
- **Receiving & Destination Confirmation**: Paramedics/dispatchers send TTL-bounded receiving requests, record hospital responses (`accept` / `decline` / `withdraw`) with responder name and channel (`phone`, `radio`, `in_person`), and confirm/change destination only when an accepted receiving request exists.
- **Driver Navigation & Browser GPS**: Driver portal (`driver.html`) loads OSRM road route (or dashed straight-line fallback), tracks `navigator.geolocation.watchPosition` (accuracy <= 100 m, stale > 30 s), posts GPS updates (`POST /v1/ambulances/:id/locations`), detects off-route (> 60 m) with 20 s reroute cooldown, and supports driver obstruction/contact reports and arrival confirmation.
- **Superadmin Control Center**: KPI overview, user/unit/hospital search, user invite (one-time link), suspend/restore user, ambulance creation, and `/health/ready` dependency status polling.
- **Synthetic Demo Seed**: `backend/scripts/seed.js` creates visibly labelled `(SYNTHETIC)` demo tenants, facilities, ambulances, and users.

---

## 3. Features That Are Incomplete or Missing

1. **Facility Discovery Staging & CSV Import (Broken Schema Default)**: `backend/migrations/004_facility_discovery_staging.sql` and `backend/scripts/import-hospital-candidates.mjs` exist, but `verification_status` has `DEFAULT 'needs_manual_verification'` which violates its own `CHECK` constraint (`'discovered','contacted','verified','rejected'`). No backend API routes or UI exist for reviewing/promoting staging candidates.
2. **Hospital Operator Portal**: The `hospital_operator` role, `facilityScope` isolation, and `POST /v1/receiving-responses` (`channel: 'portal'`) exist in the backend, but `frontend/src/utils/roles.js` has no `HOMES` entry for `hospital_operator` (nor `dispatcher` or `operations_manager`).
3. **Real Android Background GPS**: GPS is browser-only (`watchPosition`), requires `localhost` or HTTPS, stops when backgrounded, and has not been tested on a moving vehicle. No Capacitor shell or native foreground service exists yet.
4. **Live Map / WebSocket Transport**: Frontend polls every 5,000 ms (`POLL_MS = 5000`); no Socket.IO/WebSocket gateway is implemented.
5. **Event-Driven Automated Reassessment**: Reassessment is manual/on-demand; no BullMQ reassessment worker processes GPS staleness, route deviation, or hospital status changes automatically.
6. **Superadmin System Controls**: Checkboxes on `superadmin.html` (`Live GPS Telemetry for Drivers`, `Flag Unconfirmed Hospitals (> 30 min)`) are `disabled` static UI elements.
7. **OSRM Data & Live Traffic**: `routing-data/gujarat.osrm` has not been built locally yet. OSRM has no live traffic or road-closure awareness.

---

## 4. Database Tables and Relationships

### PostgreSQL (`backend/migrations/001_schema.sql` – `004_facility_discovery_staging.sql`)

All operational tables enforce tenant isolation via composite `(tenant_id, id)` foreign keys:

- **Reference & RBAC**: `tenants`, `roles`, `permissions`, `role_permissions` (`role_key -> roles.key`, `permission_key -> permissions.key`), `capability_catalog` (10 capabilities after migration `003`).
- **Identity**: `users` (`tenant_id -> tenants`, `role -> roles`, optional `(tenant_id, facility_id) -> facilities`, optional `(tenant_id, ambulance_id) -> ambulances`), `sessions` (`(tenant_id, user_id) -> users`), `refresh_tokens` (`session_id -> sessions` `ON DELETE CASCADE`).
- **Facilities**: `facilities` (`tenant_id -> tenants`, `(tenant_id, verified_by) -> users`), `facility_capabilities` (`(tenant_id, facility_id) -> facilities`, `capability_code -> capability_catalog`), `facility_status_reports` (append-only trigger `reject_mutation()`, `(tenant_id, facility_id) -> facilities`).
- **Ambulances**: `ambulances` (`tenant_id -> tenants`), `ambulance_locations` (append-only location history, `(tenant_id, ambulance_id) -> ambulances`).
- **Incidents & Routing**: `incidents` (`tenant_id -> tenants`, `(tenant_id, ambulance_id) -> ambulances`, `(tenant_id, selected_facility_id) -> facilities`), `incident_requirements` (`(tenant_id, incident_id) -> incidents`, `capability_code -> capability_catalog`), `receiving_requests` (`(tenant_id, incident_id) -> incidents`, `(tenant_id, facility_id) -> facilities`), `receiving_responses` (append-only trigger, `(tenant_id, receiving_request_id) -> receiving_requests`), `optimization_runs` (`(tenant_id, incident_id) -> incidents`), `destination_decisions` (append-only trigger, composite FKs to `incidents`, `facilities`, `receiving_requests`, and `optimization_runs`).
- **Audit & Outbox**: `audit_events` (append-only trigger), `outbox_events` (`tenant_id -> tenants`).
- **Discovery Staging (Migration `004`)**: `facility_discovery_candidates` (standalone table, not linked to `tenants` or `facilities`; keeps unverified candidates out of operational routing).

### MongoDB & Redis

- **MongoDB (`mediroute`)**: `facility_capability_profiles` and `optimization_run_documents` (enforced with `$jsonSchema` `strict`/`error` validation).
- **Redis**: `facilityCache` (30 s TTL), `routeCache` (10 min TTL for OSRM routes only), rate-limit/lockout counters, and BullMQ `mediroute-maintenance` queue.

---

## 5. API Endpoint Inventory

All `/v1/*` routes use strict Zod validation (`validateRequest`) and JWT + tenant isolation (`guard()`) unless marked public:

- **Health (`backend/src/routes/health.js`)**: `GET /health/live` (public), `GET /health/ready` (public; checks Postgres, Mongo, Redis, Optimization).
- **Auth (`backend/src/routes/auth.js`)**: `POST /v1/tenants` (public), `POST /v1/auth/login` (public), `POST /v1/auth/refresh` (cookie + Origin), `POST /v1/auth/logout` (cookie/JWT + Origin), `POST /v1/auth/accept-invite` (public + Origin), `GET /v1/me`.
- **Admin (`backend/src/routes/admin.js`)**: `GET /v1/users`, `POST /v1/users/invite`, `PATCH /v1/users/:id`, `GET /v1/tenant`, `PATCH /v1/tenant`, `GET /v1/audit`.
- **Medical (`backend/src/routes/medical.js`)**: `GET /v1/medical/capabilities`, `GET /v1/medical/facilities`, `POST /v1/medical/facilities`, `GET /v1/medical/facilities/:id`, `PATCH /v1/medical/facilities/:id`, `PUT /v1/medical/facilities/:id/capabilities`, `POST /v1/medical/facilities/:id/status`, `GET /v1/medical/facilities/:id/status-history`, `GET /v1/medical/facilities/:id/profile`, `PUT /v1/medical/facilities/:id/profile`.
- **Operations (`backend/src/routes/operations.js`)**: `GET/POST /v1/ambulances`, `PATCH /v1/ambulances/:id`, `POST /v1/ambulances/:id/locations`, `POST/GET /v1/incidents`, `GET /v1/incidents/:id`, `GET /v1/incidents/:id/timeline`, `GET /v1/incidents/:id/route`, `PATCH /v1/incidents/:id/ambulance`, `PUT /v1/incidents/:id/requirements`, `POST /v1/incidents/:id/recommendations`, `GET /v1/incidents/:id/recommendations/latest`, `POST /v1/incidents/:id/receiving-requests`, `POST /v1/incidents/:id/destination`, `POST /v1/incidents/:id/arrival`, `POST /v1/incidents/:id/handover`, `POST /v1/incidents/:id/cancel`, `GET /v1/receiving-requests`, `POST /v1/receiving-responses` (alias `/v1/medical/receiving-responses`), `POST /v1/incidents/:id/driver-reports` (alias `/v1/medical/incidents/:id/driver-reports`), `GET /v1/optimization/runs/:id`.
- **Optimizer (`optimization-service/app/api/`)**: `GET /health` (public), `POST /v1/medical/evaluate` (`x-internal-token`), `POST /v1/simulate` (`x-internal-token`).

---

## 6. Current Test Coverage and Execution Results

| Suite | Command | Status on Current Machine | Notes |
| --- | --- | --- | --- |
| **Frontend unit tests** | `cd frontend; npm test` | **PASS (18/18)** | Covers `availability`, `format`, `geo`, `gps`, `incident`, `navigation`. No tests for `client.js`, `login.js`, `paramedic/*`, `superadmin/*`, or `driver/main.js`. |
| **Frontend lint/format** | `cd frontend; npm run lint` | **NOT RUN** | `frontend/node_modules` is not installed (`eslint`/`prettier` missing). |
| **Backend unit tests** | `node --test backend/tests/unit/rules.test.js backend/tests/unit/routing.test.js` | **FAIL (2/2)** | `backend/node_modules` is not installed (`ERR_MODULE_NOT_FOUND` for `zod` and `pg`). |
| **Backend integration tests** | `cd backend; npm test` | **NOT RUN** | Requires `backend/node_modules`, `.env`, running Postgres/MongoDB/Redis, and `optimization-service/.venv` (Python 3.12). |
| **Optimizer tests** | `pytest` in `optimization-service/` | **NOT RUN** | Host has Python 3.10.11 only; `optimization-service` requires Python 3.12 (PEP 695 syntax) and `.venv` is not created. |
| **E2E smoke test** | `node tests/e2e/smoke.mjs http://localhost:8080` | **NOT RUN** | Requires full running Docker stack + `.env` + seeded DB. |

---

## 7. Docker & Local Startup Instructions

1. **Create `.env` from `.env.example`**: Generate 32-byte hex secrets for `JWT_SECRET`, `OPTIMIZATION_TOKEN`, `POSTGRES_PASSWORD`, `MONGO_PASSWORD`, `REDIS_PASSWORD`, and set `SEED_PASSWORD` (10+ chars). Replace `change-me` in `DATABASE_URL`, `MONGODB_URL`, and `REDIS_URL`.
2. **Start Docker Desktop** (currently not running).
3. **Build Gujarat OSRM map (once, ~1.5 GB disk)**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\prepare-routing.ps1
   ```
4. **Start full stack & seed**:
   ```powershell
   docker compose --profile app up -d --build
   docker compose --profile app exec backend node scripts/seed.js
   ```
5. **Local dev / tests**: Start databases (`docker compose up -d postgres mongodb redis`), install `backend` and `frontend` dependencies (`npm ci`), and run `optimization-service` with Python 3.12 (or via Docker).

---

## 8. Missing Environment Variables & Config Issues

- **`.env` file missing**: Only `.env.example` exists in repo root.
- **Required secrets blank in `.env.example`**: `JWT_SECRET` (min 32 chars), `OPTIMIZATION_TOKEN` (min 16 chars), `POSTGRES_PASSWORD`, `MONGO_PASSWORD`, `REDIS_PASSWORD`, `SEED_PASSWORD`.
- **`TRUST_PROXY` omitted from `.env.example`**: Supported by `backend/src/config/env.js:35` and set to `172.28.0.10` in `docker-compose.yml:79`, but absent from `.env.example`.
- **`ROUTING_URL` Docker override bug**: `.env.example:22` sets `ROUTING_URL=http://localhost:55000`. Because `docker-compose.yml:72` uses `${ROUTING_URL:-http://routing:5000}`, copying `.env.example` to `.env` causes the Dockerized `backend` to query `localhost:55000` inside its own container instead of `http://routing:5000`, silently degrading all Docker routing to straight-line estimates.

---

## 9. Critical Blockers

1. **Migration `004` / CSV Importer Constraint Failure**: `backend/migrations/004_facility_discovery_staging.sql:19-20` sets `DEFAULT 'needs_manual_verification'` on `verification_status`, which is rejected by its own `CHECK (verification_status IN ('discovered','contacted','verified','rejected'))`. `backend/scripts/import-hospital-candidates.mjs` omits `verification_status` on `INSERT`, so `--apply` will fail on row 1. Additionally, `sourceCode()` maps `"Vadodara District Administration directory + local business discovery"` (rows 4–5 of `vadodara-hospital-candidates.csv`) to `'manual'` instead of `'official_directory'`.
2. **Docker `ROUTING_URL` Collision**: `.env.example` `ROUTING_URL=http://localhost:55000` breaks container-to-container OSRM routing in `docker-compose.yml` unless overridden.
3. **Local Toolchain & Environment Gaps**: Docker Desktop is not running; `.env` and `routing-data/gujarat.osrm` do not exist; `backend/node_modules`, `frontend/node_modules`, and `optimization-service/.venv` are absent; host Python is 3.10.11 while `optimization-service` requires Python 3.12.
4. **Frontend Safety/UX Bugs**:
   - `frontend/src/paramedic/hospitalForm.js:146` and `frontend/src/superadmin/userModal.js:115` call `.map()` on `error.details` without checking `Array.isArray`, risking masked `TypeError`s.
   - `frontend/src/paramedic/patient.js:19-23` silently swallows capability-fetch errors.
   - `hospital_operator` has no route in `frontend/src/utils/roles.js`.
5. **N+1 Query Pattern**: `backend/src/services/alertService.js:35-46` runs per-incident queries for receiving requests, requirements, and facility details during `GET /v1/incidents`.

---

## 10. Recommended Implementation Order

1. **Phase 0B / Environment & Blocker Fixes**: Fix `004_facility_discovery_staging.sql` default/constraint mismatch and `import-hospital-candidates.mjs` `sourceCode()` mapping; fix `docker-compose.yml` / `.env.example` `ROUTING_URL` handling; install `node_modules`, set up `.env`, start Docker, build OSRM data, and run full baseline test suite (backend + frontend + optimizer + E2E).
2. **Phase 1 — Vadodara Facility Discovery & Governance**: Run dry-run and `--apply` CSV import into `facility_discovery_candidates`, reconcile with Overpass/HFR, manually verify initial 5–10 Vadodara hospitals, and add staging review/promotion endpoints.
3. **Phase 2 — Hospital Portal & Partner Workflow**: Map `hospital_operator` in `frontend/src/utils/roles.js`, build facility-scoped `hospital.html` portal (receiving inbox, capability/status updates, expiry reminders, DEMO banner), and fix `hospitalForm.js`/`patient.js` error handling.
4. **Phase 3 — Real Android GPS**: Wrap driver UI in Capacitor with a native foreground location service, coordinate/monotonicity/jump validation, and physical-device testing in Vadodara.
5. **Phase 4 — Live Map & Dynamic Route Update**: Add authenticated, tenant/incident-scoped Socket.IO rooms and server-side off-route detection/recalculation to the confirmed hospital.
6. **Phase 5 — Automated Reassessment**: Add BullMQ reassessment worker with debounce/cooldown, idempotency, fresh receiving-request requirement, and mandatory human confirmation for any destination change.
7. **Phase 6 — Local Pilot Simulation & Safety Verification**: Shadow-mode simulation, tabletop exercises, metrics collection, and formal safety/privacy review.
