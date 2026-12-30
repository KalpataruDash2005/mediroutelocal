<p align="center">
  <img src="frontend/public/favicon.svg" width="72" alt="MediRoute logo" />
</p>

<h1 align="center">MediRoute</h1>

<p align="center">The fastest road to the hospital for this vehicle, re-checked while you drive.</p>

MediRoute is dynamic routing for drivers heading to a hospital. It routes by vehicle size, learns traffic from the
vehicles that use it, goes around reported blocks and offers a better way when there is one. Companies use it
through an API. The included driver app is a working example of what they can build with it.

> [!IMPORTANT]
> A prototype. It does not know whether a hospital can take a patient or treat a condition: call ahead. It must
> never delay emergency stabilization.

## What the driver gets

- Hospital search, nearest first (OpenStreetMap `amenity=hospital` data, Gujarat-only; no clinical capability or bed
  availability).
- Visual turn-by-turn route from the device's GPS, with distance left, arrival time and speed (no voice turn-by-turn).
- A map that turns to face the direction of travel. Touch it to get north up; the recentre button turns it back.
- Live traffic drawn on the roads in green, orange and red (crowdsourced from MediRoute drivers, plus optional pan-India
  TomTom Traffic Flow & Incidents when `TOMTOM_API_KEY` is configured).
- A new route after a wrong turn, and an offer when a faster or unblocked way appears.
- One-tap reports for a blocked road, an accident or flooding.
- A screen that stays awake while GPS runs (`navigator.wakeLock`).

Directions are shown on screen only; there is no voice.

## How rerouting works

The app sends its position while a trip is active, and the server decides:

| Situation | What happens |
| --- | --- |
| Two positions in a row more than 50 m (plus GPS accuracy) off the route | The route is replaced |
| Every 30 seconds, a way saves at least 60 seconds and 10% of the time left | It is offered; the driver accepts or keeps the current one |
| A block or severe external obstacle is reported on the road ahead | A way around is offered at once |
| GPS accuracy worse than 100 m | The position is ignored |

At each 30-second check the arrival time is updated to the current speeds.

**Driver-sourced traffic** comes from vehicles using MediRoute: a road gets a live speed once two different real trips
have reported it in the last 10 minutes (simulated traffic is isolated and labelled `SIMULATED`). Elsewhere normal road
speeds apply. When `TOMTOM_API_KEY` is set, pan-India live traffic flow tiles and blocking incidents are also shown and
factored into routing/rerouting.

**Vehicles:** car, two-wheeler, ambulance, truck and bus, with optional height, width, length and weight. Trucks,
buses and anything over 2.2 m high or wide, 6 m long or 3.5 t are routed as heavy vehicles. An ambulance is routed
by ordinary traffic rules.

## Using the API

Every request carries a company's key in `X-API-Key`. The API starts a trip, takes positions, offers and accepts
routes, lists hospitals and live traffic, and records road reports.

```powershell
curl.exe -H "X-API-Key: <key>" "http://localhost:8080/v1/nav/hospitals?latitude=22.3072&longitude=73.1812&limit=3"
```

All endpoints, fields and error codes are in [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md).

## Parts

| Folder or service | What it is |
| --- | --- |
| `frontend` | Driver app: HTML, CSS, JavaScript and Leaflet, served by nginx |
| `backend` | API: Node.js and Express |
| `valhalla` | Road routing with live speeds, self-hosted ([Valhalla](https://github.com/valhalla/valhalla)) |
| PostgreSQL | Company keys (stored hashed), trips and road reports |
| Redis | Live speeds and rate limits |

All of it is free software, with map and hospital data from OpenStreetMap (ODbL). The area covered is Gujarat.

## Getting started

You need Docker Desktop. Node.js 22 or later is needed only for development.

1. Copy `.env.example` to `.env` and fill in `POSTGRES_PASSWORD` and `REDIS_PASSWORD`. To run the backend or the
   tests outside Docker, put the same values inside `DATABASE_URL` and `REDIS_URL`.
2. Build the map data and hospital list (downloads about 226 MB):

```powershell
./scripts/prepare-routing.ps1
```

3. Start everything. The first start builds the road tiles, which takes several minutes:

```powershell
docker compose --profile app up -d --build
```

4. Create a key for a company. It is printed once:

```powershell
docker compose --profile app exec backend node scripts/createApiKey.js "My company"
```

5. Open <http://localhost:8080>, enter the key, press **Start GPS** and pick a hospital.

To stop:

```powershell
docker compose --profile app stop
```

## Trying it out

### Simulated traffic

One vehicle cannot make traffic, so a simulator can fake it for a demonstration. Start a trip in the app, then run:

```powershell
docker compose --profile app exec backend node scripts/simulate.js
```

Three made-up vehicles crawl along the road ahead of you. The road turns red and, if there is a way around that
saves enough time, the app offers it. The app labels this traffic **SIMULATED**, and it disappears when the
simulator stops (after 10 minutes, or Ctrl+C).

Options: `--minutes`, `--kph`, `--ahead` and `--length` (metres), or `--from lat,lng --to lat,lng` to jam a chosen
road. Everyone on the server sees it, so never run it where real drivers are routing.

### Testing on a phone (HTTPS + ngrok / cloudflared)

Phones allow GPS only over HTTPS. Expose the frontend port with `ngrok http 8080` (or `cloudflared tunnel --url http://127.0.0.1:8081`), open the HTTPS URL on the phone, enter your company API key, and press **Start GPS**. Anyone with the tunnel URL can reach the app (it still requires a key); close the tunnel when done.

Diagnostic checks during a live phone test:
- **Weak/stale GPS rejection:** fixes with `accuracy > 100 m` show a warning and are neither sent nor navigated by; if
  no new fix arrives for `> 30 s`, the badge switches to `GPS stale`.
- **Snap-guard & flyovers/service roads:** off-route detection triggers only after 2 consecutive fixes beyond
  `50 m + accuracy`, and Valhalla rejects points outside the road map (> 1 km snap-guard) with `NO_ROUTE` (`422`).
- **Session & key persistence:** `mediroute.key`, `mediroute.vehicle`, and `mediroute.trip` persist in
  `localStorage` across page reloads; active trips resume automatically on reload.
- **Screen Wake Lock:** the app requests `navigator.wakeLock` while GPS is active and re-acquires it on
  `visibilitychange`. Locking the phone or backgrounding the browser pauses GPS reporting.

## Development

```powershell
docker compose --profile app up -d postgres redis
```

In `backend` and in `frontend`: `npm install`, `npm test`, `npm run lint`. In `frontend`, `npm run dev` serves the
app on port 5173 and expects the API on port 4000.

With the whole stack running, this checks routing, live speeds and rerouting with made-up positions (about two
minutes):

```powershell
node tests/e2e/nav.mjs http://localhost:8080 <key>
```

If the web server answers 502 after the backend container was recreated:

```powershell
docker compose --profile app restart frontend
```

## Limitations

- **Gujarat-only coverage:** map tiles, Valhalla routing, and hospitals are built from the Gujarat OSM extract only.
- **No voice turn-by-turn:** guidance is visual only; the screen must stay awake while navigating.
- **Hospital list is OSM-derived:** listed facilities come from OpenStreetMap `amenity=hospital` tags and say nothing
  about clinical capability, trauma level, or bed availability.
- Traffic is weak until many vehicles report; one vehicle alone changes nothing.
- False positions or reports from one company affect everyone.
- Indian map data often lacks road size limits, so large vehicles may be sent where they do not fit.
- "Safest" means avoiding reported blocks and roads the map says the vehicle does not fit. No accident history is
  used.
- The hospital list is whatever OpenStreetMap calls a hospital, including eye, children's and ENT hospitals.
- The driver app keeps the company key on the device.
- The public OpenStreetMap tile servers are not meant for a commercial product: host tiles before real use.
- Testing with real GPS on a moving phone is still to be done.

See [docs/DECISIONS.md](docs/DECISIONS.md) and [docs/SECURITY.md](docs/SECURITY.md).
