# Requirements traceability

States: **Done** (implemented and exercised by a test), **Partial**, **Simulated**, **Not built**.

| ID | Requirement | State | Evidence / gap |
|---|---|---|---|
| PLAT-001 | Tenant registration and isolation | Done (API) | auth and authorization tests; no registration screen |
| PLAT-002 | RBAC and invitations | Done, delivery simulated | authorization tests; invite token shown to admin |
| PLAT-003 | Branches/zones | Not built | P1 |
| PLAT-004 | Provider abstraction | Partial | adapter exists for routing only; one demo provider |
| PLAT-005/007/008 | Metering, API keys, webhooks | Not built | P1, outside MVP |
| PLAT-006 | Audit logs | Done | immutability and workflow tests |
| OPT-001 | Normalized optimization request | Partial | medical evaluate schema; no multi-stop request |
| OPT-002 | Input validation | Done | pytest |
| OPT-003/004 | Feasibility, scores, assumptions | Done | pytest; end-to-end smoke |
| OPT-005 | Async jobs | Not built | D12 |
| OPT-006 | Re-optimization after events | Partial | on demand; alerts prompt the user |
| OPT-007 | Input/output references | Done | outbox to MongoDB test |
| OPT-008 | Labelled simulation | Done | pytest; `/v1/simulate` |
| MED-001/002 | Incident and requirements | Done | backend tests; smoke |
| MED-003/004 | Capability directory, status freshness | Done | backend tests; stale/unknown labelled |
| MED-005 | Explicit accept/decline | Done | recorded with responder name and channel (D19) |
| MED-006 | Filter then rank | Done | pytest exclusion codes |
| MED-007 | Route, ETA, ambulance position | Partial | road routes for ranking and navigation (OSRM), no live traffic; position from device GPS (checked with faked positions, not on a moving device) |
| MED-008 | Reassess and propose alternatives | Partial | alerts plus manual re-run |
| MED-009 | Human confirmation | Done | smoke and backend tests |
| MED-010 | Arrival and handover | Done | smoke |
| MED-011 | Immutable history | Done | trigger tests |

## MVP acceptance criteria (PRD 17.2)
| Criterion | Result |
|---|---|
| End-to-end workflow in demo | Met: API smoke (all checks passed); main path also run in the browser |
| Missing capability excluded with reason | Met |
| Stale/unknown never shown as confirmed | Met. Note: a stale facility can still be selected once it has accepted (D5) |
| Declined facility cannot be accepting destination | Met |
| Route and ETA labelled with source and freshness | Met (labelled simulated) |
| No silent destination change | Met |
| Key actions recorded with actor, time, incident | Met |
| Tenant A cannot access Tenant B in API and UI | Met for API tests; no separate UI test |
| Synthetic data visibly marked | Met |

## Test results (2026-12-28)
Backend 65/65, optimizer 65/65, frontend 17/17 unit tests, lint clean, end-to-end smoke all passed through nginx.
Independent QA ran before the last fixes and the frontend rebuild (backend 60/60 then; its one failure, rate
limiting, is fixed).

**Not verified in the browser:** handover, cancel, ambulance reassignment, suspend/restore, adding an ambulance,
superadmin hospitals tab, Contact Control, Recalculate, mission switcher, offline behaviour. No automated UI tests.
