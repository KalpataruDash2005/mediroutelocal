# Security

## Controls
- Every `/v1/nav` call needs a company API key: 24 random bytes, stored only as a SHA-256 hash.
- A company reads and changes only its own trips and reports. Reports themselves are visible to all.
- Strict request schemas, parameterized SQL, rate limits per key and per address, no secrets in source.
- nginx overwrites `X-Forwarded-For`; the backend trusts only the nginx address. The app builds its page without `innerHTML`.

## Open before real use
- **False data:** one company's positions or reports change everyone's routes. There are no plausibility checks.
- **Key on the driver's device:** the driver app stores the company key in the browser. Anyone with the device has it,
  and there is no key rotation or revocation command (set `nav_clients.active` to false).
- **Location data:** trips keep their start, destination, route and last position without a retention limit.
- **Outside services:** browsers load map tiles from OpenStreetMap, which shows roughly where a driver is, and
  fonts from Google. Routing and the hospital list stay local.
- TLS, encryption at rest, backups, secret manager, penetration test.
