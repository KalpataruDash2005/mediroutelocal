# API (`/v1/nav`)

For companies. Every request carries `X-API-Key`; create one with `node scripts/createApiKey.js "Name"`
(in Docker: `docker compose --profile app exec backend node scripts/createApiKey.js "Name"`). Limit:
6000 requests per minute per key. A company sees only its own trips; road reports are shared by all.

Vehicle: `{ "type": "car"|"two_wheeler"|"ambulance"|"truck"|"bus", "height", "width", "length", "weight" }`
(metres and tonnes, all but `type` optional). Trucks, buses and anything over 2.2 m high or wide, 6 m long
or 3.5 t are routed as heavy vehicles.

| Method and path | Body | Returns |
|---|---|---|
| `GET /hospitals?latitude&longitude&q&limit` | | hospitals, nearest first: `name`, `address`, `latitude`, `longitude`, `distanceKm` (straight line) |
| `POST /route` | `origin`, `destination`, `vehicle` | one route |
| `POST /trips` | same | `201`: `tripId`, `route`, `offer`, `traffic` |
| `GET /trips/:id` | | the trip |
| `POST /trips/:id/positions` | `latitude`, `longitude`, `accuracy?` (m), `speedKph?` | the trip plus `offRoute`, `changed` |
| `POST /trips/:id/accept` | `offerId` | the trip with the offered route |
| `POST /trips/:id/end` | | `status: "ended"` |
| `GET /traffic?south&north&west&east` | | roads with a live speed: `path`, `kph`, `level` (`free`, `slow`, `heavy`), `simulated` |
| `POST /reports` | `latitude`, `longitude`, `type` (`road_blocked`, `accident`, `flooded`), `minutes?` (default 60) | `201`: report |
| `GET /reports?south&north&west&east` | | active reports |
| `DELETE /reports/:id` | | withdraws your own report |

Route: `distanceKm`, `durationSeconds`, `geometry` (`[latitude, longitude]`), `steps` (`turn`, `instruction`, `street`, `atKm`), `blocksIgnored`
(true when no road avoids the reported blocks).

Rerouting, decided on each position:
- Two fixes more than 50 m (plus accuracy) off the route: the route is replaced (`changed: true`).
- Every 30 s, or at once when a block is reported ahead: an `offer` with `reason` `faster` (saves at least
  60 s and 10%) or `blocked_ahead`. It applies only after `accept`.
- Fixes with accuracy worse than 100 m are ignored.
- At each re-check `route.durationSeconds` is updated to the whole route at the current speeds, so the arrival
  time follows the traffic.

Traffic comes only from vehicles using this API: a road gets a live speed once `TRAFFIC_MIN_VEHICLES` (2)
different trips reported it in the last 10 minutes. Elsewhere normal road speeds apply.
`traffic.simulatedRoadSegments` counts roads whose speed includes made-up data from the simulator; show it as such.

Success is `{ "data": ... }`. Errors are `{ "success": false, "error": { "code", "message", "details" }, "requestId" }`:
`VALIDATION_ERROR` (400), `UNAUTHENTICATED` (401), `NOT_FOUND` (404), `CONFLICT` (409), `NO_ROUTE` (422),
`RATE_LIMITED` (429), `HOSPITALS_UNAVAILABLE`, `ROUTING_UNAVAILABLE` (503).

`GET /health/live` and `GET /health/ready` (no key) report PostgreSQL, Redis and the routing server.
