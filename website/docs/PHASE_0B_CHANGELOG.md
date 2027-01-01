# MediRoute — Phase 0B Changelog (Critical Blocker Fixes)

**Date:** 2026-12-29  
**Scope:** Fix migration `004` default/check mismatch, CSV importer source classification and dry-run/testability, staging CSV quoting bug, and Docker `ROUTING_URL` collision.

---

## Modified & Added Files

1. `backend/migrations/004_facility_discovery_staging.sql`
   - Changed `verification_status` `DEFAULT` from `'needs_manual_verification'` to `'discovered'` so it satisfies `CHECK (verification_status IN ('discovered','contacted','verified','rejected'))`.
   - Preserved all existing constraints and kept `facility_discovery_candidates` isolated from operational `facilities`.

2. `backend/scripts/import-hospital-candidates.mjs`
   - Explicitly inserted `verification_status = 'discovered'` in the `INSERT INTO facility_discovery_candidates` statement.
   - Updated `sourceCode()` to classify combined `"Vadodara District Administration directory + local business discovery"` strings as `'official_directory'`, while preserving `'abdm_hfr'`, `'openstreetmap'`, `'local_business_listing'`, and `'manual'`.
   - Moved `pg` import to dynamic import inside `--apply` execution and extracted `buildCandidateRow` / `runImport` so dry-run and unit tests execute without requiring a live Postgres connection or `pg` loaded.
   - Preserved dry-run as the default, `--apply` requirement for writes, and `ON CONFLICT (source_key) DO NOTHING` idempotency.

3. `data/import-staging/vadodara-hospital-candidates.csv`
   - Quoted the `notes` field on row 11 (`Parul Sevashram Hospital`) where an unquoted comma (`verify facility contact, entrance and capabilities.`) previously caused `parseCsv` to fail with `CSV row 11 has 16 columns; expected 15.`

4. `backend/tests/unit/importHospitalCandidates.test.js` *(new)*
   - Added 7 unit tests covering CSV parsing, `sourceCode()` classification, default `verificationStatus` (`'discovered'`) and `liveResourceStatus` (`'unknown'`), deterministic duplicate `source_key`s, dry-run non-write behavior, `--apply` `ON CONFLICT (source_key) DO NOTHING` SQL generation, and static verification of migration `004`.

5. `docker-compose.yml`
   - Changed `backend` `ROUTING_URL` from `${ROUTING_URL:-http://routing:5000}` to `${DOCKER_ROUTING_URL:-http://routing:5000}` so host `.env` `ROUTING_URL=http://localhost:55000` cannot silently override internal Docker service routing.

6. `.env.example`
   - Clarified `ROUTING_URL=http://localhost:55000` as host-only (noting Docker Compose uses `http://routing:5000` unless `DOCKER_ROUTING_URL` is set).
   - Documented `TRUST_PROXY` (unset for direct host runs; `172.28.0.10` in Docker).

---

## Verification Results

| Check | Command | Outcome | Notes |
| --- | --- | --- | --- |
| **Importer unit tests** | `node --test backend/tests/unit/importHospitalCandidates.test.js` | **PASS (7/7)** | Includes migration `004` static default/check constraint validation. |
| **Importer dry-run** | `node backend/scripts/import-hospital-candidates.mjs` | **PASS** | Validated all 17 rows in `vadodara-hospital-candidates.csv` with no DB writes. |
| **Frontend unit tests** | `cd frontend; npm test` | **PASS (18/18)** | All 6 pure unit test suites pass. |
| **Docker Compose config** | `docker compose --profile app config` (with `ROUTING_URL=http://localhost:55000` in env) | **PASS** | Verified `backend` resolves `ROUTING_URL: http://routing:5000` and `TRUST_PROXY: 172.28.0.10`. |
| **Existing backend unit tests** | `node --test backend/tests/unit/rules.test.js backend/tests/unit/routing.test.js` | **FAIL (2/2)** | `backend/node_modules` is not installed (`ERR_MODULE_NOT_FOUND` for `zod`, `pg`). |
| **Backend integration / Optimizer / E2E** | `npm test` (backend), `pytest` (optimizer), `smoke.mjs` | **NOT RUN** | Docker Desktop is stopped, `.env` is absent, `node_modules` is missing, and host Python is 3.10.11 (optimizer requires 3.12). |

---

## Unresolved Issues (Pending Environment Provisioning)

- Docker Desktop is not running; `.env` and `routing-data/gujarat.osrm` have not been created yet.
- `backend/node_modules` and `frontend/node_modules` are not installed, and `optimization-service` requires Python 3.12 (or Docker) to run `pytest`.
- Remaining non-blocker items from Phase 0 (`hospital_operator` frontend portal, `alertService.js` N+1 queries, `hospitalForm.js` / `userModal.js` `error.details` guard) are deferred to their respective phases.
