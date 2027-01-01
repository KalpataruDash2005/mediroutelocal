# MediRoute — Implementation Status

**Scope:** Vadodara district, Gujarat · zero-cost local development · existing Android phone GPS · prototype only.

## Phase 0 — Baseline Audit & Environment Setup
- [x] Read core documentation, Docker Compose, migrations, backend, frontend, and optimizer codebases
- [x] Document architecture, database schema, API inventory, and blockers in `docs/BASELINE_AUDIT.md`
- [x] Run available frontend unit tests (`18/18` passing)
- [x] Fix critical blockers (migration `004` default/check mismatch, `sourceCode()` mapping, CSV row 11 quoting, Docker `ROUTING_URL` collision)
- [x] Create `.env` from `.env.example` and start Docker Desktop (`postgres`, `mongodb`, `redis`)
- [x] Install `backend` and `frontend` dependencies (`npm ci`)
- [ ] Set up local Python 3.12 `.venv` for `optimization-service` (blocked: host only has Python 3.10; awaiting official Python 3.12 install — see `docs/PHASE_0C_VERIFICATION.md`)
- [ ] Build Gujarat OSRM routing data (`scripts/prepare-routing.ps1`)
- [ ] Run and pass full baseline test suite (remaining backend integration suites + E2E smoke after Python 3.12 `.venv` & OSRM build)

## Phase 1 — Vadodara Facility Discovery & Data Governance
- [ ] Verify migration `004_facility_discovery_staging.sql` and run `npm run import:facility-candidates` (dry-run, then `--apply`)
- [ ] Run Overpass query for Vadodara district hospitals and reconcile with district directory / ABDM HFR
- [ ] Manually verify first 5–10 Vadodara hospitals (emergency intake, ambulance entrance coordinates, contact, data owner)
- [ ] Keep unverified capabilities and live resources `unknown`
- [ ] Add staging review/promotion workflow (never auto-promote unverified candidates into operational `facilities`)

## Phase 2 — Hospital Portal & Partner Workflow
- [ ] Add `hospital_operator` route mapping in `frontend/src/utils/roles.js`
- [ ] Build facility-scoped hospital operator UI (`hospital.html`) for receiving inbox (`accept`/`decline` with reasons), capability verification, and status/open-bays updates
- [ ] Add status expiry reminders (expired status becomes `stale`/`unknown`, never `available`)
- [ ] Fix frontend `error.details` handling (`hospitalForm.js`, `userModal.js`) and capability-load error surfacing (`patient.js`)
- [ ] Display explicit DEMO / prototype banner and operator audit trail

## Phase 3 — Real Android GPS
- [ ] Add Capacitor Android shell around existing driver UI
- [ ] Implement native Android foreground location service with persistent notification and runtime permission flow
- [ ] Enforce timestamp monotonicity, accuracy bounds, and impossible-jump rejection in backend `POST /v1/ambulances/:id/locations`
- [ ] Surface GPS quality, last-sent timestamp, and offline queue state in driver UI
- [ ] Complete physical-device field test (screen locked, backgrounded, battery saver, network loss/reconnect)

## Phase 4 — Live Map & Dynamic Route Update
- [ ] Add authenticated Socket.IO rooms scoped to tenant, incident, and ambulance
- [ ] Broadcast accepted GPS updates to paramedic/dispatcher map without 5s polling refresh
- [ ] Implement accuracy-aware route deviation detection and versioned route recalculation to the *already-confirmed* destination
- [ ] Display route source (`osrm` vs `straight_line`), `calculated_at`, ETA, and no-live-traffic notice

## Phase 5 — Automated Reassessment
- [ ] Implement BullMQ reassessment worker for material events (decline, status/capability expiry, stale GPS, route deviation, driver obstruction)
- [ ] Add debounce/cooldown, idempotency keys, dead-letter handling, and `audit_events` logging
- [ ] Require fresh hospital acceptance and authorized human confirmation before any destination change

## Phase 6 — Local Pilot Simulation & Safety Verification
- [ ] Run shadow-mode simulation with synthetic incidents and GPS traces
- [ ] Conduct tabletop exercises with hospital/ambulance partners
- [ ] Measure GPS freshness, ETA error, response latency, and audit completeness
- [ ] Complete independent clinical, legal, privacy, and security review before any real-patient use
