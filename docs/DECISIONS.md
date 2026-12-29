# Decisions

Source of truth: `docs/Global_Route_Optimization_Platform_Detailed_PRD_v2.docx` (v2.0), as amended by the
project brief. Where they conflict, the brief wins and the conflict is listed here.

## Conflicts between PRD and brief

| # | PRD says | Brief says | Decision |
|---|----------|-----------|----------|
| C1 | Node.js + Express + TypeScript | No TypeScript | JavaScript ES modules only. |
| C2 | PostgreSQL + PostGIS | No PostGIS | Plain PostgreSQL; distance is computed in the optimization service. |
| C3 | PostgreSQL only, Redis/BullMQ | Adds MongoDB | PostgreSQL + MongoDB + Redis, ownership in DATABASE_SCHEMA.md. |
| C4 | HTML, CSS, Vanilla JavaScript | Stack line says HTML/CSS/JS; four other sections require React | Plain HTML, CSS and JavaScript (ES modules, Vite for dev and build). Confirmed by the user: keep vanilla, no React. |

## Clarifications of unclear requirements

| # | Topic | Decision |
|---|-------|----------|
| D1 | Who is a tenant? | The coordinating organization. Hospital operators are invited users inside that tenant, scoped to one facility. Cross-organization federation is not in the MVP. |
| D2 | Roles | `tenant_admin`, `operations_manager`, `dispatcher`, `ambulance_operator`, `hospital_operator`. Platform Super Admin, Billing, API Client, Consumer are outside the MediRoute MVP. |
| D3 | Who confirms a destination? | Holders of `destination:confirm` (`dispatcher`, `operations_manager`). Real clinical authority protocols must be agreed with a pilot partner. |
| D4 | Freshness threshold | Configurable `STATUS_FRESHNESS_MINUTES`, default 30. Older reports are `stale`; no report is `unknown`. Neither is ever shown as confirmed. |
| D5 | Stale data and filtering | Stale/unknown operational status does not exclude a facility (it can still be asked), but it is labelled. A latest report of `not_accepting` blocks selection even when stale. |
| D6 | Capability status | Only `available` satisfies a requirement. `unavailable`, `unknown` or absent excludes. |
| D7 | Pending receiving request lifetime | Expires after `RECEIVING_REQUEST_TTL_MINUTES`, default 15. Acceptance stays until the hospital withdraws it. To be validated with the pilot. |
| D8 | Routing provider | No authorized provider exists. `demo-straight-line` (great-circle distance x road factor, fixed average speed) behind an adapter, always labelled simulated. |
| D9 | Ambulance GPS | No approved feed. Locations are entered manually or simulated, with `source` recorded. |
| D10 | Invitations | No email integration. The invite token is returned to the inviting admin once (simulated delivery). |
| D11 | Where OR-Tools is used | CP-SAT picks the optimal destination under hard constraints in the shared core. For a single destination this equals sorting; it is the seam for later multi-stop verticals. |
| D12 | PRD `/v1/optimization/jobs` | PRD calls the endpoints illustrative. MVP optimization is synchronous; async jobs (OPT-005, P1) are not implemented. |
| D13 | Out of scope | Billing, usage metering, API keys, webhooks, SSO/MFA, delivery/fleet/consumer modules. |
| D14 | Audit immutability | Database trigger rejects UPDATE/DELETE on audit and decision tables. A database superuser can still bypass it. |
| D15 | Essential capability fields | Open (PRD section 21). The seeded catalog is demo data only. |
| D16 | Optimizer outage | Recommendations return a controlled 503. Receiving requests and destination confirmation keep working; ETA is recorded as unavailable. Software must not delay care. |
| D17 | Three pages only (user, 2026-12-28) | Superadmin, Paramedic, Ambulance Driver, using the designs in `docs/design/`, plus a sign-in gate. The brand board is a logo reference. |
| D18 | Where the patient workflow lives | On the Paramedic page, beside Hospitals & Facilities. |
| D19 | Hospital acceptance without a hospital page | The paramedic records the hospital's phone/radio answer with the responder's name and channel (PRD MED-005 "authorized responder"). The hospital_operator API stays for a future portal. |
| D20 | Design controls that would mislead | System Controls are read-only: there is no GPS feed, and the stale-report flag must not be switchable off. Driver turn guidance, street names and speed have no real source, so they are simulated along a fictional street grid and labelled simulated on screen. |
| D21 | Confirmation and open requests | Confirming a destination cancels the incident's other open requests; changing destination means asking again. |
| D22 | Requirement changes | Open requests are cancelled, except the confirmed destination's, which raises an alert; the incident returns to `open` if it was awaiting acceptance. |
| D23 | Ambulance assignment | One active incident per ambulance (409 otherwise). |
| D24 | Route origin | Pickup point before confirmation; last recorded ambulance position afterwards. |
| D25 | Access audit volume | `incident.viewed` is recorded at most once per user and incident every 15 minutes because screens poll. |
| D26 | Known limitation: lockout | Five failed logins lock an account for 15 minutes, so someone who knows an email can lock it deliberately. |
| D27 | Driver UI (user, 2026-12-28) | Follows `docs/design/driver-3d.webp` and `driver-flat.webp` (one layout, 3D/flat toggle). Supersedes `driver.html`. |
| D28 | Asking again after a refusal (user, 2026-12-29) | A declined or withdrawn hospital can be asked again with a written reason. The old answer stays in history and the hospital must accept again. |
| D29 | Undoing an arrival (user, 2026-12-29) | The paramedic or the driver can reverse an arrival with a reason, then withdraw the hospital or pick another accepted one. |
| D30 | Stale ambulance position (user, 2026-12-29) | A position older than 2 minutes is not routed from and is shown as old. |
| D31 | Patient on board | Recorded by the paramedic or driver; cleared when the ambulance is replaced. Routes lead to the pickup until then. Replaces D24. |
| D32 | Driver reports | Obstruction and contact requests stay as incident alerts until acknowledged. No call is placed: the driver gets a phone link to a per-organization control number. |

**Road navigation and Vadodara (user request, 2026-12-28).** The driver page is a flat Leaflet map only; the drawn
3D city was removed. The route comes from `GET /v1/incidents/:id/route`: the backend asks an OSRM server
(`ROUTING_URL`), caches road answers in Redis for 10 minutes and falls back to a labelled straight line.  Demo data and map defaults are in Vadodara.

**Road-based ranking (user request, 2026-12-28).** The backend measures road distance and time to every candidate
with one OSRM table request and passes them to the optimizer (`road` per candidate plus `roadSource`; all or none).
Hard constraints are unchanged. Without road figures the optimizer ranks by straight line. Ranking, confirmation and
the driver route share one origin rule: the pickup, or the ambulance position recorded since the destination was
first confirmed.

**Device GPS (user request, 2026-12-28).** Replaces the simulated drive. Tracking starts only on the driver's
action. Fixes worse than 100 m are shown but not used or recorded; no fix for 30 s is shown as stale. More than 60 m
off the route records the position and fetches a new route, at most every 20 s. Arrival stays a human confirmation.
The `simulated` and `manual` location sources remain for seed data and tests.

**Self-hosted routing (user request, 2026-12-28).** An OSRM container serves a Gujarat cut of Geofabrik's western
India extract; the public router is no longer used. OSRM snaps any point to its nearest road, so an answer that moved
a point more than 1 km is rejected and treated as unavailable.
