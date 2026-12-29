<p align="center">
  <img src="frontend/public/favicon.svg" width="72" alt="MediRoute logo" />
</p>

<h1 align="center">MediRoute</h1>

<p align="center">The fastest road to the hospital for this vehicle, re-checked while you drive.</p>

MediRoute is a routing service for drivers heading to a hospital. It routes by vehicle size, learns traffic from
the drivers who use it, routes around reported blocks and offers a better way when there is one. Companies use it
through an API; the included driver app shows what they can build with it.

> [!IMPORTANT]
> A prototype. It does not know whether a hospital can take a patient or treat a condition: call ahead. It must
> never delay emergency stabilization.

## What it does

- **Driver app:** search hospitals, turn-by-turn route from the device's GPS, a map that turns with you, live
  traffic in green, orange and red, rerouting, block reports.
- **Vehicles:** car, two-wheeler, ambulance, truck, bus, with optional height, width, length and weight.
- **Traffic:** from positions sent by vehicles on the service. A road needs two different vehicles before its
  speed counts; elsewhere normal road speeds apply.
- **API:** the same functions for companies, with one key each. See [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md).

## Parts

| Folder or service | What it is |
| --- | --- |
| `frontend` | Driver app: HTML, CSS, JavaScript and Leaflet, served by nginx |
| `backend` | API: Node.js and Express |
| `valhalla` | Road routing, self-hosted ([Valhalla](https://github.com/valhalla/valhalla)) |
| PostgreSQL, Redis | Companies, trips and reports; live speeds |

All of it is free software, with map and hospital data from OpenStreetMap (ODbL). The area is Gujarat.

## Getting started

Needs Docker Desktop. Node.js 22 or later is needed only for development.

1. Copy `.env.example` to `.env` and fill in `POSTGRES_PASSWORD` and `REDIS_PASSWORD` (and the same values inside
   `DATABASE_URL` and `REDIS_URL` if you run the backend outside Docker).
2. Build the map data and hospital list (downloads about 226 MB):

```powershell
./scripts/prepare-routing.ps1
```

3. Start everything. The first start builds the road tiles, which takes several minutes:

```powershell
docker compose --profile app up -d --build
```

4. Create a key for a company:

```powershell
docker compose --profile app exec backend node scripts/createApiKey.js "My company"
```

Open <http://localhost:8080>, enter the key and press **Start GPS**.

## Development

```powershell
docker compose --profile app up -d postgres redis
```

In `backend`: `npm install`, `npm test`, `npm run lint`. In `frontend`: `npm install`, `npm test`, `npm run lint`,
`npm run dev`. With the whole stack running, `node tests/e2e/nav.mjs http://localhost:8080 <key>` checks routing,
live speeds and rerouting with made-up positions (about two minutes).

### Simulated traffic

One vehicle cannot make traffic, so a simulator can fake it for a demonstration. Start a trip in the app, then run:

```powershell
docker compose --profile app exec backend node scripts/simulate.js
```

Three made-up vehicles crawl along the road ahead of you. Within a few minutes the app should offer a way around.
The app labels this traffic **SIMULATED**, and it disappears when the simulator stops (after 10 minutes, or Ctrl+C).
Everyone on the server is affected, so do not run it where real drivers are routing.
`--from lat,lng --to lat,lng` jams a chosen road instead.

### Testing on a phone

Phones allow GPS only over https. A tunnel to port 8080, for example `ngrok http 8080`, gives an https address.
Anyone with that address can reach the app; it asks for a key. Close the tunnel afterwards.

If the web server answers 502 after the backend container was recreated: `docker compose --profile app restart frontend`.

## Limitations

- Traffic is weak until many vehicles report; one vehicle alone changes nothing.
- False positions or reports from one company affect everyone.
- Indian map data often lacks road size limits, so large vehicles may be sent where they do not fit.
- "Safest" means avoiding reported blocks and roads the map says the vehicle does not fit. No accident data is used.
- The public OpenStreetMap tile servers are not for a commercial product: host tiles before real use.

See [docs/DECISIONS.md](docs/DECISIONS.md) and [docs/SECURITY.md](docs/SECURITY.md).
