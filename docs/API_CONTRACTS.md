# API contracts

**Path prefixes as implemented:** only the capability catalog and facility routes are under `/v1/medical`.
Ambulance, incident, receiving, audit and optimization-run routes are directly under `/v1`
(receiving-responses and driver-reports also answer under `/v1/medical`). The PRD's illustrative
`/v1/medical/incidents` path is therefore not implemented.

## Envelope
Success `{ "success": true, "data": ... }`. Error `{ "success": false, "error": { "code", "message", "details"? }, "requestId" }`.
Codes: VALIDATION_ERROR 400, UNAUTHENTICATED 401, TOKEN_EXPIRED 401, FORBIDDEN 403, NOT_FOUND 404 (also for
other tenants' records), CONFLICT 409, VERSION_CONFLICT 409, FACILITY_NOT_ELIGIBLE 422, ACCEPTANCE_REQUIRED 422,
RATE_LIMITED 429, OPTIMIZER_UNAVAILABLE 503, INTERNAL 500. JSON is camelCase; times are ISO-8601 UTC.

## Auth
Access token: `Authorization: Bearer <jwt>` (15 min). Refresh token: HttpOnly, SameSite=Strict cookie
`mr_refresh`, path `/v1/auth`, rotated on every refresh.

| Method & path | Body | data |
|---|---|---|
| POST /v1/tenants (public) | {organizationName, organizationType: hospital_group or ambulance_operator or emergency_coordination, region, fullName, email, password} | Session (201) |
| POST /v1/auth/login | {email, password} | Session |
| POST /v1/auth/refresh | - (cookie) | Session |
| POST /v1/auth/logout | - | {loggedOut:true} |
| POST /v1/auth/accept-invite | {token, password} | Session |
| GET /v1/me | | User |

Session = {accessToken, expiresIn, user: User}
User = {id, email, fullName, role, permissions[], facilityId, ambulanceId, status, tenant:{id,name}}
Password: 10-72 bytes.

## Permissions
| Permission | tenant_admin | operations_manager | dispatcher | ambulance_operator | hospital_operator |
|---|---|---|---|---|---|
| tenant:manage, user:manage | x | | | | |
| audit:read | x | x | | | |
| facility:read | x | x | x | x | own facility only |
| facility:manage (create/edit) | x | x | | | |
| facility:report (capabilities, status, profile) | x | x | | | own facility only |
| ambulance:read | x | x | x | own only | |
| ambulance:manage | x | x | | | |
| ambulance:location | | x | x | own only | |
| incident:create, incident:manage, recommendation:run, receiving:request | | x | x | | |
| incident:read | x | x | x | own ambulance only | |
| receiving:read | x | x | x | | own facility only |
| receiving:respond | | | | | own facility only |
| destination:confirm | | x | x | | |
| incident:progress (arrival, handover) | | x | x | own ambulance only | |

`receiving:respond` belongs only to the hospital operator of that facility: acceptance must come from the receiver.

## Three-page UI amendment (2026-12-28)
UI roles: Superadmin = `tenant_admin`, Paramedic = new role `paramedic`, Ambulance Driver = `ambulance_operator`.
Other roles remain valid in the API but have no screen.

- `paramedic` permissions: facility:read, facility:manage, facility:report, ambulance:read, ambulance:location,
  incident:create, incident:read, incident:manage, recommendation:run, receiving:request, receiving:read,
  receiving:record, destination:confirm, incident:progress.
- `receiving:record` (paramedic, tenant_admin): record a response the hospital gave by phone/radio.
  POST /v1/medical/receiving-responses then requires {responderName: string, channel: phone or radio or in_person}.
  Each response carries {responderName|null, channel, responder (the recording or responding user)}.
  A hospital_operator responding directly uses channel `portal` and sends neither field.
- Facility status reports accept optional `openBays` (int 0-999); Facility.availability includes `openBays|null`.
  Open bays are information only and never imply acceptance.
- Capability catalog includes: trauma_center, icu, cardiac_cath_lab, stroke_unit, burn_unit,
  pediatric_emergency, imaging_ct_mri, operating_theater.
- POST /v1/medical/incidents/:id/driver-reports {type: obstruction or contact_request, note?} -> {recorded:true}
  (permission incident:progress; writes an audit/timeline event; nothing is transmitted elsewhere).

## Users and tenant
- GET /v1/users -> User[]
- POST /v1/users/invite {email, fullName, role, facilityId?, ambulanceId?} -> {user, inviteToken} (201). facilityId required for hospital_operator, ambulanceId for ambulance_operator.
- PATCH /v1/users/:id {status?: active or disabled, role?, facilityId?, ambulanceId?} -> User (cannot disable or demote yourself; revokes sessions; changing to hospital_operator / ambulance_operator requires the matching link)
- GET /v1/tenant, PATCH /v1/tenant {name?, region?, controlPhone?|null}
- POST /v1/users/:id/reinvite -> {user, inviteToken} (`user:manage`; only while the invitation is pending; the old link stops working)

## Facilities (/v1/medical)
- GET /capabilities -> [{code,label}]
- GET /facilities -> Facility[]
- GET /facilities/:id -> Facility
- POST /facilities {name, latitude, longitude, address, contactName, contactPhone, dataOwner} -> Facility (201)
- PATCH /facilities/:id (same fields optional, isActive) -> Facility
- PUT /facilities/:id/capabilities {capabilities:[{code, status, expectedUpdatedAt?}], source} -> Facility. With expectedUpdatedAt (null: nothing recorded), 409 if that capability has been reported since.
- POST /facilities/:id/status {status, source, note?} -> Facility (201)
- GET /facilities/:id/status-history -> [{id,status,source,note,reportedBy:{id,fullName},reportedAt}]
- GET /facilities/:id/profile -> {attributes, equipment, notes, updatedAt}
- PUT /facilities/:id/profile {attributes: object, equipment: string[], notes: string} -> same

Facility = {id, name, latitude, longitude, address, contactName, contactPhone, dataOwner, verifiedAt, isSynthetic,
isActive, capabilities:[{code,label,status,source,updatedAt}],
availability:{state: fresh or stale or unknown, status: accepting or limited or not_accepting or unknown,
source|null, reportedAt|null, ageMinutes|null}}

## Ambulances
- GET /ambulances -> [{id, callSign, vehicleType, status, isSynthetic, location:{latitude,longitude,source,recordedAt}|null}]
- POST /ambulances {callSign, vehicleType}; PATCH /ambulances/:id {vehicleType?, status?: available or out_of_service}
- POST /ambulances/:id/locations {latitude, longitude, source: manual or simulated} -> Ambulance

## Incidents
- POST /incidents {pickupLatitude, pickupLongitude, pickupDescription, occurredAt?, ambulanceId?} + optional header `Idempotency-Key` -> Incident (201; 200 on replay)
- GET /incidents?status=active|closed|all -> IncidentSummary[]
- GET /incidents/:id -> Incident
- PATCH /incidents/:id/ambulance {ambulanceId} -> Incident
- PUT /incidents/:id/requirements {capabilityCodes: string[] (min 1)} -> Incident
- POST /incidents/:id/recommendations {objective?: eta or distance} -> Recommendation
- GET /incidents/:id/recommendations/latest -> Recommendation or null
- POST /incidents/:id/receiving-requests {facilityIds: uuid[], reaskReason?} -> Incident (201). 422 FACILITY_NOT_ELIGIBLE with details[] if any facility lacks a requirement, declined/withdrew, is inactive or reports not_accepting. reaskReason allows asking a facility that declined or withdrew; it must accept again.
- GET /receiving-requests?status=pending|all -> Request[] (hospital inbox: own facility)
- POST /receiving-responses {receivingRequestId, decision: accept or decline or withdraw, reason?} -> Request. reason required for decline/withdraw. An accepted request may be accepted again only after the requirements changed (clears that alert).
- POST /incidents/:id/destination {facilityId, confirmed: true, expectedVersion: int, reason?} -> Incident. reason required when changing. 422 ACCEPTANCE_REQUIRED without an accepted request.
- POST /incidents/:id/arrival {expectedVersion}; POST /incidents/:id/handover {expectedVersion, note?}
- POST /incidents/:id/cancel {expectedVersion, reason}
- POST /incidents/:id/arrival/revert {expectedVersion, reason} -> Incident (`incident:progress`)
- POST /incidents/:id/patient-on-board {expectedVersion} -> Incident (`incident:progress`)
- POST /incidents/:id/driver-reports/acknowledge -> Incident (`incident:manage`). Clears the DRIVER_OBSTRUCTION and DRIVER_CONTACT_REQUEST alerts.
- Incident also has patientOnBoardAt|null and ambulancePositionStale; IncidentSummary has destinationAtRisk (an alert other than a driver report).
- GET /incidents/:id/timeline -> [{id, action, actor:{id,fullName,role}, reason, details, createdAt}]
- GET /v1/audit?limit=100 -> same shape plus incidentId, targetType, targetId
- GET /v1/optimization/runs/:id -> {id, incidentId, status, createdAt, documentStatus: stored or pending, request, response}

Incident status: open -> awaiting_acceptance -> destination_confirmed -> arrived -> handed_over; or cancelled.
IncidentSummary = {id, reference, status, pickupLatitude, pickupLongitude, pickupDescription, occurredAt,
ambulance:{id,callSign}|null, destination:{id,name}|null, version, isSynthetic, hasAlert}
Incident = IncidentSummary + {requirements:[{code,label}], receivingRequests: Request[],
destinationDecisions:[{id, facility:{id,name}, previousFacility|null, decisionType, confirmedBy:{id,fullName},
confirmedAt, reason, distanceKm|null, etaMinutes|null, routeProvider, routeDataAt}],
destinationFacility: Facility|null, ambulanceLocation|null, alerts:[{code,message}], arrivedAt, handoverCompletedAt}
Request = {id, incidentId, incidentReference, facility:{id,name}, status, requiredCapabilities:[{code,label}],
requestedAt, expiresAt, respondedAt|null, responses:[{decision, responder:{id,fullName}, reason, respondedAt}]}
Ambulance operators and hospital operators get the same shapes restricted to their own records.

Recommendation = {runId, createdAt, status: feasible or infeasible, message, isSimulated,
routeProvider:{name,type,description}, objective, assumptions: string[],
ranked:[{facilityId, name, latitude, longitude, rank, distanceKm, etaMinutes, availability:{state,status,reportedAt,source},
receivingStatus, selectable, explanation: string[]}],
excluded:[{facilityId, name, reasons:[{code,message}]}]}

## Health
GET /health/live -> {status:"ok"}; GET /health/ready -> {status: ok or degraded or unavailable, dependencies:{postgres,mongodb,redis,optimization}}. 503 only when PostgreSQL is down.

## Optimization service (internal)
All `/v1` routes require header `X-Internal-Token`. `GET /health` is open. Errors: FastAPI 422 / 401.

POST /v1/medical/evaluate
```json
{ "requestId": "str", "simulation": true, "referenceTime": "tz-aware", "objective": "eta|distance",
  "origin": {"latitude": 0, "longitude": 0}, "requiredCapabilities": ["icu"], "statusFreshnessMinutes": 30,
  "candidates": [ {"facilityId": "str", "name": "str", "location": {"latitude":0,"longitude":0},
    "capabilities": [{"code":"icu","status":"available|unavailable|unknown","updatedAt":"tz-aware"}],
    "operationalStatus": {"status":"accepting|limited|not_accepting|unknown","reportedAt":"tz-aware","source":"str"} ,
    "receivingStatus": "none|pending|accepted|declined|withdrawn|expired|cancelled"} ] }
```
`operationalStatus` may be null.
Response:
```json
{ "requestId":"str","engineVersion":"str","generatedAt":"","status":"feasible|infeasible","message":"str",
  "isSimulated": true, "objective":"eta",
  "routeProvider":{"name":"demo-straight-line","type":"simulated","description":"str"},
  "assumptions":["str"],
  "ranked":[{"facilityId","name","rank","distanceKm","etaMinutes","availability":{"state","status","reportedAt","source"},"receivingStatus","selectable","explanation":["str"]}],
  "excluded":[{"facilityId","name","reasons":[{"code","message"}]}] }
```
Exclusion codes: MISSING_CAPABILITY, CAPABILITY_UNAVAILABLE, CAPABILITY_UNKNOWN, NOT_ACCEPTING, DECLINED, WITHDRAWN.
`ranked` = facilities passing all hard constraints, best first; `selectable` only when receivingStatus is accepted.
The backend adds `latitude`/`longitude` to ranked entries and `runId`/`createdAt`.

POST /v1/simulate {seed:int, facilityCount:int(1-50)} -> {isSimulated:true, scenario: <evaluate request>, result: <evaluate response>} (deterministic per seed).

## Road route (2026-12-28)
`GET /v1/incidents/:id/route` (`incident:read`; ambulance operators only for their own ambulance).
Data: `{ source: "osrm"|"straight_line", facilityId, distanceKm, durationMinutes, geometry: [[lat,lon]],
steps: [{ type, modifier, street, atKm }], leg: "to_pickup"|"to_hospital", positionStale }`. 409 while no destination is confirmed or the incident is closed.
Until the patient is on board, a position at most 2 minutes old gives a `to_pickup` route from the ambulance;
without one the route runs from the pickup to the hospital. Once on board it runs from the recent position, or
from the pickup with `positionStale: true`.

Rate limits: 600 requests a minute per signed-in user (per address when not signed in), and 3000 per address.

Optimizer `POST /v1/medical/evaluate` (internal) optionally takes `roadSource: { name, description }` with
`road: { distanceMeters, durationSeconds }` on every candidate; supplying only some is rejected. The response's
`routeProvider.type` is then `road`, otherwise `simulated`.

`POST /v1/ambulances/:id/locations` accepts `source` `gps` (driver device), `manual` or `simulated`.
