# MediRoute — Zero-Cost Local Implementation Plan

**Locked scope:** Vadodara district, Gujarat · local development only · existing Android phone · no paid APIs, subscriptions, hosted services or paid software.

## Non-negotiable boundaries

- This is a development/prototype plan, not approval for clinical use.
- Synthetic data must remain visibly labelled DEMO.
- A directory record is not proof of emergency capability, bed availability or willingness to receive a patient.
- Never auto-change the receiving hospital. Reassessment may calculate and recommend alternatives; a fresh hospital acceptance and authorized human confirmation are required.
- No paid traffic provider is used. OSRM uses OSM road geometry and does not provide live traffic.
- Local development may use public OSM tiles at modest volume with attribution; do not treat the public tile service as production infrastructure or bulk-download it.

## Existing implementation to preserve

- Express modular backend, PostgreSQL, MongoDB, Redis, Python FastAPI + OR-Tools.
- Self-hosted OSRM is already configured in Docker Compose; `scripts/prepare-routing.ps1` downloads a western India extract and clips the Gujarat routing region.
- Facility, capability, facility-status, receiving-request/response, destination-decision, audit and ambulance-location tables already exist.
- Backend includes `ambulanceService`, `facilityService`, `receivingService`, `recommendationService`, `routeService` and a routing adapter.
- Hospital operator role and backend receiving-response path exist, but the README says there is no hospital-facing screen.

## Known gaps confirmed from the uploaded repository

1. Hospital and ambulance seed data are synthetic.
2. No external facility discovery/import pipeline or source-ID deduplication workflow exists.
3. Hospital capabilities and operational status need real partner verification; the current database cannot infer these from a directory listing.
4. Driver GPS is browser-based, requires localhost/HTTPS and a visible page; moving-vehicle/background behaviour has not been field-tested.
5. No WebSocket/Socket.IO live location broadcast is documented/implemented in the inspected architecture.
6. No live traffic or road-closure provider exists. OSRM is traffic-unaware.
7. Reassessment is on-demand/alert-driven rather than a robust event-driven worker pipeline.
8. No hospital operator frontend exists.
9. Current local setup uses PostgreSQL, MongoDB, Redis, optimizer and OSRM containers; 8 GB RAM requires staged startup and limited regional extracts.

## Target architecture (all local)

- Android: Capacitor shell around the existing driver UI plus a native Android foreground location service. The service posts signed/authenticated GPS updates to the local API while a foreground notification is active. Validate Android version, permissions, battery behaviour and network loss.
- API: existing Express service remains the system of record and validates device/user/ambulance scope, coordinate bounds, accuracy, timestamp monotonicity and rate limits.
- Live transport: Socket.IO/WebSocket gateway in the same backend process initially; Redis Pub/Sub only if separate backend processes are later needed.
- Persistence: existing PostgreSQL `ambulance_locations`; keep latest-location query/index efficient and apply retention policy to history.
- Routing: existing self-hosted OSRM for road routes/route matrix; do not silently present straight-line fallback as a road route. Mark routing source and fallback clearly.
- Map: existing Leaflet; use OSM attribution. Public OSM tiles are for low-volume development only.
- Reassessment: BullMQ/Redis worker consumes material events (off-route, stale GPS, hospital status/acceptance change, road obstruction), applies debounce/cooldown, recomputes eligible facilities and route ETAs, writes a ReassessmentEvent/audit entry, and publishes recommendation. Destination remains unchanged until authorized approval and accepted receiving request.
- Hospital portal: existing hospital_operator role and backend APIs should be surfaced through a dedicated facility-scoped screen for capability/status updates and receiving inbox.

## Phase 0 — Baseline and safeguards

- Keep an untouched copy/branch of the uploaded source.
- Run current backend/frontend/optimizer tests before changes and save results.
- Confirm Docker Desktop, disk space and available memory.
- Use demo tenant/data only; no patient-identifying data.
- Document all current endpoints and migrations before schema changes.

**Exit gate:** clean baseline test report and reproducible local startup.

## Phase 1 — Vadodara facility discovery and data governance (started)

### Sources

1. Vadodara District Administration hospital directory: official seed list, but limited and not a live resource feed.
2. ABDM Health Facility Registry (HFR): use its official portal and apply for sandbox/API access if needed. HFR is a facility registry, not a live bed/ICU/acceptance API. Sandbox credentials require an application/approval workflow; do not assume anonymous bulk export.
3. OpenStreetMap/Overpass: discover geospatial candidates and coordinates. Community-mapped data is unverified; preserve OSM object type/ID and attribution. Respect public Overpass limits; do not hammer shared endpoints.
4. Direct facility verification: call/email the facility and request written permission/participation. Confirm emergency intake, services, contact, data owner and a designated operator.

### Data rules

- Import discovery results into a staging register first, not straight into operational `facilities`.
- Deduplicate by HFR Facility ID when confirmed; otherwise use normalized name + address + phone as a review suggestion, never an automatic merge.
- Coordinates must be geocoded and checked against the correct ambulance entrance, not guessed from the postal address.
- Capability states: `verified_available`, `verified_unavailable`, `unknown`, `stale`.
- Resource availability states: `available`, `unavailable`, `unknown`, `stale`, with source, reported_at, expires_at and verifier.
- Receiving acceptance is incident-specific and must be explicit, timestamped and attributable to an authorized hospital responder.
- Do not populate live beds/ICU/ventilator counts from Google listings, OSM tags, public brochures or assumptions.

### Initial discovery batch

See `data/import-staging/vadodara-hospital-candidates.csv`. It is a research register, not a verified operational directory. The official district directory entries and local discovery entries are clearly labelled. Capability, live status, coordinates and receiving participation remain pending verification.

**Exit gate:** first 5–10 facilities manually verified, source/owner recorded, coordinates checked, at least one hospital operator willing to test the portal. If no partner/data-sharing path exists, stop before representing real availability.

## Phase 2 — Hospital portal and partner workflow

- Add facility onboarding/review state and external source identifiers.
- Build facility-scoped hospital operator UI using existing role and receiving endpoints.
- Add capability verification, operational status freshness, incident receiving inbox and accept/decline reasons.
- Add status expiry and reminders; expired status becomes unknown/stale, never available.
- Add an explicit test/demo banner and operator audit trail.

**Exit gate:** a hospital operator can sign in, update only their facility, answer an incident request and see a timestamped audit trail.

## Phase 3 — Real Android GPS

- Add Capacitor Android project and native foreground location service.
- Ask for runtime foreground/background location permissions only when required; explain why and show persistent notification during tracking.
- Send timestamp, lat/lon, horizontal accuracy, speed, bearing, provider and device session ID.
- API rejects out-of-order/stale samples and impossible jumps; mark stale after configured timeout.
- Driver app shows tracking permission, GPS quality, last sent time and offline queue state.
- Test screen locked, app backgrounded, battery saver, GPS denied, poor accuracy, network loss and reconnect on a physical phone.

**Exit gate:** repeatable physical-device route test with measured update latency and no silent stale-location display.

## Phase 4 — Live map and dynamic route update

- Add Socket.IO authenticated rooms scoped to tenant, incident and ambulance permissions.
- Publish accepted GPS updates; dispatcher map updates without refresh.
- Detect route deviation using OSRM route geometry/map matching and accuracy-aware thresholds.
- Recalculate route to the already-confirmed hospital on material deviation; retain previous route version and reason.
- Display route source, calculated_at, ETA and fallback warning.

**Exit gate:** driver movement updates dispatcher map and a deviation creates a new route version to the same confirmed destination.

## Phase 5 — Automated reassessment

- Event sources: facility decline, facility status/capability change, acceptance expiry, ambulance GPS stale, route deviation and manually reported obstruction.
- Add idempotent event handling, debounce/cooldown, retry/dead-letter handling and audit logs.
- Re-run hard eligibility checks before ranking; unknown/stale facilities cannot be treated as confirmed available.
- Obtain fresh receiving acceptance for a proposed new facility.
- Human approval is mandatory for destination change; driver receives the confirmed new route only after approval.

**Exit gate:** automated recommendation is explainable, reproducible and cannot change destination without acceptance + authorization.

## Phase 6 — Local pilot simulation and safety verification

- Run shadow mode with simulated incidents and GPS first.
- Conduct tabletop exercises with a hospital/ambulance partner before any live workflow.
- Measure GPS freshness, ETA error, hospital response time, reassessment latency, false reroutes and audit completeness.
- Independent clinical, legal, privacy and security review is required before any real-patient use.

## Free-only constraints and honest limitations

- OSM data is open, but public tile/Overpass infrastructure is shared and rate-limited. For sustained use, run local extracts/services; no public service guarantee.
- OSRM has no live traffic. Reassessment can use new GPS, route deviation, road incidents entered by operators and hospital changes, but must not claim traffic-aware ETA.
- ABDM HFR access is subject to its own registration/approval process. Public facility registration does not expose live hospital resources.
- Android app distribution/signing, mobile data, hardware, internet and hosting are not guaranteed free. This plan stays local and uses an existing phone.

## Immediate next actions

1. Review and verify the discovery CSV; remove duplicates and out-of-district entries.
2. Run an Overpass query for all `amenity=hospital` / `healthcare=hospital` objects inside the Vadodara district boundary; preserve OSM IDs and source timestamp.
3. Compare OSM results against HFR and the district administration list.
4. Call the first 5–10 facilities and record only confirmed facts.
5. Design the facility-source staging migration and CSV importer only after the required identifiers and coordinate policy are agreed.

### Phase 1 implementation artifact added in this package

- `backend/migrations/004_facility_discovery_staging.sql` creates a separate staging table. It does not insert candidates into tenant operational `facilities` and has constraints that keep live resources `unknown` until verified.
- `backend/scripts/import-hospital-candidates.mjs` imports the CSV into staging only. Default mode is dry-run; `--apply` is required to write to the local database.
- After `npm ci` in `backend`, apply migrations using the existing migration runner, then run `npm run import:facility-candidates` (dry-run). Only after reviewing the CSV and backup, run `npm run import:facility-candidates -- --apply`.
- The importer has been syntax-checked; CSV has been checked for 17 rows and all rows remain `NOT_GEOCODED` / `UNKNOWN`. Database migration and importer execution have not been run in this environment because project dependencies and a configured local database are not present.
