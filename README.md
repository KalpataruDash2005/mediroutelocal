# MediRoute (Phase 1 MVP)

Decision support for routing an ambulance to a suitable hospital that has explicitly accepted the patient.
It is **not** a clinical, triage or dispatch authority, and it must never delay emergency stabilization.
The demo area is **Vadodara**. The map and roads are real (OpenStreetMap); hospitals and ambulances are **synthetic**,
and ambulance positions come from the driver device's GPS once the driver starts it.

## Pages
| Page | Who | What |
|---|---|---|
| Ambulance Driver | `ambulance@` | confirmed destination, 2D Leaflet road navigation from the device GPS, arrival, obstruction/contact notes |
| Paramedic | `paramedic@` | patient incident, required facilities, hospital answers, destination confirmation, hospital directory |
| Superadmin | `admin@` | users and invites, ambulances, hospitals, read-only system controls |

Demo emails end in `@demo.mediroute.test`; the password is `SEED_PASSWORD` in your `.env`.

## Run (Docker Desktop required)
1. Create `.env` from `.env.example` and fill every empty value (the file explains how).
2. Start everything:
```powershell
docker compose --profile app up -d --build
```
3. Load the demo data:
```powershell
docker compose --profile app exec backend node scripts/seed.js
```
4. Open http://localhost:8080

Stop with `docker compose --profile app down` (add `-v` to erase the databases).

## Tests
Databases must be running (`docker compose up -d postgres mongodb redis`).
```powershell
cd optimization-service; py -3.12 -m venv .venv; .\.venv\Scripts\pip install -r requirements-dev.txt; .\.venv\Scripts\python -m pytest; cd ..
```
```powershell
cd backend; npm ci; npm test; npm run lint; cd ..
```
```powershell
cd frontend; npm ci; npm test; npm run lint; npm run build; cd ..
```
End-to-end against the running stack (after seeding):
```powershell
node tests/e2e/smoke.mjs http://localhost:8080
```

## Local frontend development
`cd frontend; npm run dev` serves http://localhost:5173 and proxies to the backend on port 4000.

## Documentation
`docs/`: ARCHITECTURE, API_CONTRACTS, DATABASE_SCHEMA, DECISIONS, SECURITY, REQUIREMENTS_TRACEABILITY,
AGENT_PROTOCOL, TASK_BOARD. Your page designs are in `docs/design/`.

## Known limitations
- Road routes come from your own OSRM router (`ROUTING_URL`, the `routing` service in Docker Compose). Build its
  Gujarat map once with `powershell -ExecutionPolicy Bypass -File scripts\prepare-routing.ps1`; until then the
  app shows labelled straight-line estimates. No live traffic. The data takes about 1.3 GB of disk and covers a
  rectangle around Gujarat; a point more than 1 km from a mapped road also gets a straight line.
- Hospital ranking, the confirmation-time ETA and the driver route use the same OSRM server. If it cannot measure
  every candidate, the whole ranking falls back to straight-line estimates (x 1.3 at 40 km/h) and says so. 
- Map tiles come from the public OpenStreetMap server, whose usage policy does not allow heavy production use.
- GPS needs `http://localhost` or HTTPS, so a phone opening the app by LAN address cannot use it until TLS is set up.
  The page must stay open and on screen; phones pause location in the background or when locked.
- No email delivery, radio/voice channel or hospital system integration.
- Hospital acceptance is typed in by the paramedic from a phone/radio answer; there is no hospital screen.
- An acceptance does not expire until withdrawn (DECISIONS D7).
- Not reviewed for legal, privacy or clinical safety. Do not use with real patients.
- Not production-hardened: HTTP only, demo cookie settings, app connects to PostgreSQL as superuser.
