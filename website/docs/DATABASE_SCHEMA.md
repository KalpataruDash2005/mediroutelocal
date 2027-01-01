# Database schema and ownership

Every entity has exactly one authoritative owner. All access goes through `backend/src/repositories/<db>/`.

## PostgreSQL (authoritative relational and transactional data)
All tenant-owned tables carry `tenant_id` and every query filters by it. UUID primary keys.

| Table | Key columns | Notes |
|---|---|---|
| tenants | id, name, type, region, status | |
| roles, permissions, role_permissions | key | seeded by migration |
| users | tenant_id, email (unique, lower-case), full_name, password_hash, role, facility_id, ambulance_id, status(invited/active/disabled), invite_token_hash, invite_expires_at | |
| sessions | user_id, tenant_id, created_at, revoked_at, revoke_reason | one per login; refresh refused and session revoked after SESSION_MAX_HOURS |
| refresh_tokens | session_id, token_hash (unique), expires_at, used_at | rotation; reuse revokes session |
| capability_catalog | code, label | demo catalog |
| facilities | tenant_id, name, latitude, longitude, address, contact_name, contact_phone, data_owner, verified_by, verified_at, is_synthetic, is_active | |
| facility_capabilities | facility_id, tenant_id, capability_code, status(available/unavailable/unknown), source, verified_by, updated_at | unique(facility_id, capability_code) |
| facility_status_reports | tenant_id, facility_id, status(accepting/limited/not_accepting/unknown), source, note, open_bays (int 0-999, nullable), reported_by, reported_at | append-only; latest wins; open bays are information only |
| ambulances | tenant_id, call_sign (unique per tenant), vehicle_type, status(available/assigned/out_of_service), is_synthetic | |
| ambulance_locations | tenant_id, ambulance_id, latitude, longitude, source(manual/simulated/gps), recorded_by, recorded_at | |
| incidents | tenant_id, reference, status, pickup_latitude, pickup_longitude, pickup_description, occurred_at, ambulance_id, created_by, selected_facility_id, version, requirements_recorded_by/at, arrived_at, handover_completed_at, closed_at, idempotency_key, is_synthetic | unique(tenant_id, idempotency_key) |
| incident_requirements | incident_id, capability_code, entered_by, entered_at | mandatory hard constraints |
| receiving_requests | tenant_id, incident_id, facility_id, status(pending/accepted/declined/withdrawn/expired/cancelled), requested_by, requested_at, expires_at, responded_at | one open (pending/accepted) per incident+facility |
| receiving_responses | tenant_id, receiving_request_id, decision(accept/decline/withdraw), responder_id, reason, responder_name, channel(portal/phone/radio/in_person, default portal), responded_at | append-only; `portal` has no responder_name, other channels require it; responder_id is the recording or responding user |
| destination_decisions | tenant_id, incident_id, facility_id, previous_facility_id, decision_type(selection/change), confirmed_by, confirmed_at, reason, receiving_request_id, optimization_run_id, distance_km, eta_minutes, route_provider, route_data_at | append-only |
| optimization_runs | tenant_id, incident_id, objective, status, provider, is_simulated, duration_ms, requested_by, created_at | summary; full document in MongoDB |
| audit_events | tenant_id, actor_id, actor_role, action, incident_id, target_type, target_id, reason, details(jsonb), request_id, created_at | append-only (trigger) |
| outbox_events | tenant_id, event_type, payload(jsonb), status(pending/done/dead), attempts, next_attempt_at, last_error | transactional outbox |

Tenant consistency is enforced with composite foreign keys `(tenant_id, x_id) -> x(tenant_id, id)` where a row
links two tenant-owned entities.

## MongoDB (flexible documents)
| Collection | Owner of | Document | Indexes | Retention |
|---|---|---|---|---|
| facility_capability_profiles | extensible facility metadata (not the capability status) | {tenantId, facilityId, schemaVersion, attributes{}, equipment[], notes, updatedBy, updatedAt} | unique(tenantId, facilityId) | life of facility |
| optimization_run_documents | full optimizer request/response and explanations | {_id: runId, tenantId, incidentId, schemaVersion, request{}, response{}, createdAt} | (tenantId, incidentId, createdAt); TTL on createdAt | 365 days |

Both have `$jsonSchema` validators. No external integrations exist, so there are no integration payload collections.

## Redis (temporary only)
| Key | Purpose | TTL | If unavailable |
|---|---|---|---|
| rl:{scope}:{id} | rate-limit counters | window | in-process fallback |
| login:fail:{sha256(email)} | brute-force lockout | 15 min | in-process fallback |
| cache:facilities:{tenantId}:v{version} | facility directory rows (freshness computed after read) | 30 s | read PostgreSQL |
| cache:facilities:{tenantId}:version | incremented after each facility write; read before the database query | 24 h, renewed on write | caching skipped |
| bull:* | BullMQ queue (outbox dispatch, request expiry) | jobs removed on completion | resumes on reconnect |

`maxmemory 256mb`, `maxmemory-policy noeviction` (BullMQ requirement); every application key has a TTL.

## Cross-database consistency
No distributed transactions.
1. **Optimization run**: PostgreSQL transaction writes `optimization_runs` + `outbox_events`; the dispatcher
   upserts the MongoDB document by `_id = runId` (idempotent) with backoff, `dead` after 8 attempts, requeued by the maintenance job after a 15 minute cool-off once MongoDB is reachable.
2. **Facility cache**: version incremented after commit, so a concurrent reader cannot refill old rows; 30 s TTL bounds staleness. Safety checks read PostgreSQL directly.
3. **Capability profile**: MongoDB only, after PostgreSQL confirms the facility belongs to the tenant.

## Operation routing
| Operation | PostgreSQL | MongoDB | Redis |
|---|---|---|---|
| register, login, refresh, invite | yes | - | rate limit, lockout |
| facility directory / capabilities / status | yes | - | cache |
| facility profile | ownership check | yes | - |
| incidents, requests, decisions, handover, audit | yes | - | rate limit |
| recommendations | run + outbox | document (via outbox) | queue |

## Repository API

Imports: `repositories/{postgres,mongodb,redis}/index.js` export one namespace per module
(`import { incidents, audit } from '../repositories/postgres/index.js'`). Results are camelCase with `Date`
timestamps; missing rows are `null`. Every PostgreSQL function takes an optional last argument `db`
(a transaction client). When a function has optional options before `db`, pass `undefined` or `{}` to skip them.
`lock` is `'update'` or `'share'`; use it only inside `withTransaction`. pg errors are not translated
(`23505` unique, `23503` foreign key, `23514` check, `23001` append-only).

| Module | Functions |
|---|---|
| config/database/postgres | `pool`, `withTransaction(async (client) => ...)`, `pingPostgres()`, `closePostgres()` |
| config/database/mongodb | `getMongoDb()` (applies validators/indexes once), `pingMongo()`, `closeMongo()` |
| config/database/redis | `getRedis()`, `connectRedis(timeoutMs)` (call at start-up), `createBullConnection({worker})`, `pingRedis()`, `closeRedis()` |
| config/migrate | `migrate({log})` |
| tenants | `createTenant({name,type,region})`, `findTenantById(tenantId)`, `updateTenant(tenantId,{name,region})` |
| reference | `listPermissionsForRole(role)`, `listCapabilities()` |
| users | `createUser({tenantId,email,fullName,passwordHash,role,facilityId,ambulanceId,status,inviteTokenHash,inviteExpiresAt})`, `findUserById(tenantId,userId,{lock})`, `findUserByEmailForLogin(email)` (has passwordHash), `findUserByInviteTokenHash(hash,{lock})`, `listUsers(tenantId)`, `updateUser(tenantId,userId,{fullName,role,status,facilityId,ambulanceId})`, `activateInvitedUser(tenantId,userId,passwordHash)`. Users include `tenantName`, `tenantStatus` |
| sessions | `createSession({tenantId,userId})`, `findSessionById(tenantId,sessionId)`, `revokeSession(tenantId,sessionId,reason)`, `revokeUserSessions(tenantId,userId,reason)`, `createRefreshToken({sessionId,tokenHash,expiresAt})`, `findRefreshTokenByHash(hash,{lock})` -> {id,sessionId,expiresAt,usedAt,userId,tenantId,revokedAt,sessionCreatedAt}, `markRefreshTokenUsed(sessionId,tokenId)` -> boolean |
| facilities | `listFacilities(tenantId,{facilityId,facilityIds,activeOnly})`, `findFacilityById(tenantId,id,{lock})`, `createFacility(tenantId,data)`, `updateFacility(tenantId,id,patch)`, `upsertFacilityCapabilities(tenantId,id,[{code,status}],{source,verifiedBy})`, `createStatusReport({tenantId,facilityId,status,source,note,reportedBy,reportedAt})`, `listStatusHistory(tenantId,id,{limit})`. Facility rows carry `capabilities[]` and `latestStatus` or null; the service derives `availability` |
| ambulances | `listAmbulances(tenantId,{ambulanceId})`, `findAmbulanceById(tenantId,id,{lock})`, `createAmbulance(tenantId,{callSign,vehicleType})`, `updateAmbulance(tenantId,id,{vehicleType,status})`, `addAmbulanceLocation({tenantId,ambulanceId,latitude,longitude,source,recordedBy,recordedAt})` |
| incidents | `createIncident({tenantId,pickupLatitude,pickupLongitude,pickupDescription,occurredAt,ambulanceId,createdBy,idempotencyKey,isSynthetic})` -> {incident,created}, `findIncidentById(tenantId,id,{lock})`, `findIncidentByIdempotencyKey(tenantId,key)`, `listIncidents(tenantId,{status,ambulanceId,limit})`, `updateIncident(tenantId,id,patch,{expectedVersion})` (bumps version; null on mismatch; `{}` patch only bumps), `listRequirements(tenantId,incidentId)`, `replaceRequirements(tenantId,incidentId,codes,enteredBy)`. Incident rows add `ambulanceCallSign`, `destinationName`, `destinationRequestStatus`, `destinationOperationalStatus` (for alerts) |
| receiving | `listReceivingRequests(tenantId,{incidentId,facilityId,statuses,limit})`, `findReceivingRequestById(tenantId,id,{lock})` (both return contract `Request` plus facilityId, requestedBy), `createReceivingRequest({tenantId,incidentId,facilityId,requestedBy,expiresAt})` (null if one is open), `transitionReceivingRequest(tenantId,id,{from:[...],to})` (null if state moved), `createReceivingResponse({tenantId,receivingRequestId,decision,responderId,reason})`, `cancelOpenReceivingRequests(tenantId,incidentId,{exceptFacilityId})`, `expireDueReceivingRequests({tenantId})` (no tenantId = system job) |
| destinations | `createDestinationDecision({tenantId,incidentId,facilityId,previousFacilityId,decisionType,confirmedBy,reason,receivingRequestId,optimizationRunId,distanceKm,etaMinutes,routeProvider,routeDataAt})`, `listDestinationDecisions(tenantId,incidentId)` |
| optimizationRuns | `createOptimizationRun({id,tenantId,incidentId,objective,status,provider,isSimulated,durationMs,requestedBy})`, `findOptimizationRunById(tenantId,id)`, `findLatestOptimizationRun(tenantId,incidentId)` |
| audit | `createAuditEvent({tenantId,actorId,actorRole,action,incidentId,targetType,targetId,reason,details,requestId})`, `listIncidentTimeline(tenantId,incidentId)`, `listAuditEvents(tenantId,{limit})` |
| outbox | `createOutboxEvent({tenantId,eventType,payload})`, `claimDueOutboxEvents({limit,leaseSeconds})` (system-wide, counts the attempt), `markOutboxEventDone(tenantId,id)`, `markOutboxEventFailed(tenantId,id,message,{maxAttempts})`, `requeueDeadOutboxEvents({cooldownSeconds})` (system-wide) |
| mongodb facilityProfiles | `findFacilityProfile(tenantId,facilityId)`, `upsertFacilityProfile(tenantId,facilityId,{attributes,equipment,notes,updatedBy})` |
| mongodb optimizationRunDocuments | `upsertRunDocument({runId,tenantId,incidentId,request,response,createdAt})`, `findRunDocument(tenantId,runId)`, `findLatestRunDocument(tenantId,incidentId)` |
| redis rateLimit | `hitRateLimit(scope,id,windowSeconds)` -> {count,resetSeconds} |
| redis loginFailures | `getLoginFailures(email)`, `recordLoginFailure(email)`, `clearLoginFailures(email)`, `LOCKOUT_SECONDS`; the service chooses the threshold |
| redis facilityCache | `getCachedFacilities(tenantId)` -> {version,rows}, `setCachedFacilities(tenantId,version,rows)`, `invalidateFacilityCache(tenantId)`; a miss when Redis is down |

Enumerations are in `models/constants.js`. Permission keys are exactly the names in the API_CONTRACTS matrix;
"own facility/ambulance only" scoping is the service layer's job.
