# Security

## Controls
- JWT access tokens (15 min, algorithm/issuer/audience/expiry pinned); user and session re-checked in PostgreSQL per request.
- Opaque refresh tokens, stored hashed, HttpOnly SameSite=Strict cookie, rotated, reuse revokes the session, 24 h absolute limit.
- bcrypt (configurable rounds, 72-byte limit). Login lockout and Redis rate limits with in-process fallback.
- RBAC permissions, tenant filter on every query, composite tenant foreign keys, resource-level checks (404 across tenants).
- Strict request schemas (unknown keys rejected). Parameterized SQL. No secrets in source.
- Append-only audit, decision, response and status tables (database triggers).
- nginx overwrites X-Forwarded-For; the backend trusts only the nginx address. Frontend builds DOM without innerHTML.

## Review findings (2026-12-28, backend and optimizer)
| Finding | Severity | State |
|---|---|---|
| Rate limit bypass via forged X-Forwarded-For | medium | fixed, rechecked through nginx |
| Concurrent refresh revokes the session | medium | mitigated: cross-tab lock in the client; a lost refresh response still signs the user out |
| Dead outbox events never retried (QA) | medium | fixed |
| Stale facility cache after write | low | fixed (versioned keys) |
| No absolute session lifetime | low | fixed |
| No source IP in logs/audit | low | fixed |
| Email existence revealed by register/invite | low | accepted until email delivery exists |
| Demo defaults: COOKIE_SECURE=false, seed password in container env, PostgreSQL superuser | low | open: change before any real deployment |

No critical or high findings. The rewritten frontend did not get a separate independent security review.

## Outside services
Routing runs locally (the `routing` container), so route coordinates are not sent to an outside router. Browsers
still load map tiles from OpenStreetMap, and the requested tiles show roughly which area a device is viewing,
including a driver's area while GPS follows them. Host the tiles too before real use.

## Location data
The driver starts and stops GPS tracking; the browser also asks permission (`Permissions-Policy: geolocation=(self)`).
Positions are stored per ambulance with an audit row, at most every 10 s. There is no retention limit or deletion yet.

## Threats not addressed
TLS, encryption at rest, MFA/SSO, secret manager, backups, penetration test, dependency audit of Python packages,
deliberate account lockout by someone who knows an email (D26), one paramedic both recording and confirming an
acceptance (D19).
