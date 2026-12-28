<p align="center">
  <img src="frontend/public/favicon.svg" width="72" alt="MediRoute logo" />
</p>

<h1 align="center">MediRoute</h1>

<p align="center">
  Get the patient to a hospital that can treat them <em>and has agreed to receive them</em>.
</p>

MediRoute helps a paramedic choose a receiving hospital and guides the ambulance driver there. It filters out
hospitals that lack the required facilities, ranks the rest by road travel time, records the hospital's answer and
keeps an audit trail of every decision.

> [!IMPORTANT]
> This is a Phase 1 prototype with **synthetic hospital and ambulance data**. It is not a clinical, triage or dispatch
> system, has had no clinical-safety or legal review, and must never delay emergency stabilization. Do not use it with
> real patients.

## Contents

- [Screenshots](#screenshots)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Getting started](#getting-started)
- [Development](#development)
- [Project layout](#project-layout)
- [Limitations](#limitations)
- [Documentation](#documentation)

## Screenshots

Demo data throughout. The hospitals are synthetic, and the driver's position is set by a test script.

### Ambulance Driver

![Driver screen: road route on the map with the next turn, distance and arrival time](docs/screenshots/driver.png)

### Paramedic

![Paramedic screen: an incident, its required facilities and the ranked hospitals](docs/screenshots/paramedic.png)

### Superadmin

![Superadmin screen: summary counts and the list of users with their roles](docs/screenshots/superadmin.png)

## What it does

| Screen | Used by | What they can do |
| --- | --- | --- |
| **Paramedic** | Crew with the patient | Open an incident, pick the facilities needed, rank hospitals, record each hospital's answer, confirm the destination, hand over |
| **Ambulance Driver** | Driver | Follow the road route on a 2D map with device GPS, get rerouted, report an obstruction, confirm arrival |
| **Superadmin** | Coordinator | Invite and suspend users, manage ambulances and hospitals |

A typical trip:

1. The paramedic records the pickup and the required facilities, for example emergency department and ICU.
2. MediRoute excludes unsuitable hospitals, says why, and ranks the others by road time.
3. The paramedic calls or radios a hospital and records that it accepted or declined.
4. A person confirms the destination. The system never picks or changes it on its own.
5. The driver starts GPS, follows the route and confirms arrival.

### Safety rules

- A hospital cannot become the destination until it has explicitly accepted the patient.
- Old or missing availability is shown as *stale* or *unknown*, never as confirmed.
- A reported open bed does not mean acceptance.
- Destination changes need a reason and a human confirmation, and are kept in an append-only history.

## How it works

```mermaid
flowchart LR
  Web["Web app<br/>HTML, JavaScript, Leaflet<br/>served by nginx"] --> API["API<br/>Node.js + Express"]
  API --> Optimizer["Optimizer<br/>FastAPI + OR-Tools"]
  API --> Router["Road router<br/>OSRM, Gujarat"]
  API --> PG[("PostgreSQL<br/>authoritative records")]
  API --> Mongo[("MongoDB<br/>documents")]
  API --> Redis[("Redis<br/>cache, limits, queues")]
  Web -. map tiles .-> OSM["OpenStreetMap"]
```

| Part | Technology |
| --- | --- |
| Web | Vanilla JavaScript, Vite, Tailwind CSS, Leaflet |
| API | Node.js, Express, JWT with rotating refresh tokens, bcrypt, role-based access, per-organization isolation |
| Optimizer | Python, FastAPI, OR-Tools |
| Routing | Self-hosted [OSRM](https://project-osrm.org/) on OpenStreetMap data |
| Data | PostgreSQL 16, MongoDB 7, Redis 7 |

## Getting started

### Requirements

- Docker Desktop, running
- About 1.5 GB of free disk for the map data
- Node.js, to generate secrets and run tests
- Windows PowerShell for the map build script

### 1. Configure

```powershell
Copy-Item .env.example .env
```

Fill every empty value in `.env`. Generate each secret and password with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Also replace each `change-me` in the three database URLs with the matching password (used when you run the backend
or its tests outside Docker). `SEED_PASSWORD` is the sign-in password for the demo accounts.

### 2. Build the road map (once)

Downloads about 226 MB of OpenStreetMap data and builds the Gujarat road network in a few minutes.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\prepare-routing.ps1
```

### 3. Start

```powershell
docker compose --profile app up -d --build
```

```powershell
docker compose --profile app exec backend node scripts/seed.js
```

Open **http://localhost:8080** and sign in with one of these accounts and your `SEED_PASSWORD`:

| Account | Screen |
| --- | --- |
| `paramedic@demo.mediroute.test` | Paramedic |
| `ambulance@demo.mediroute.test` | Ambulance Driver |
| `admin@demo.mediroute.test` | Superadmin |

To stop, run `docker compose --profile app down`. Adding `-v` also **erases all database data**.

## Development

For the web app with live reload (backend running), then open http://localhost:5173:

```powershell
cd frontend; npm ci; npm run dev
```

### Tests

Start the databases first:

```powershell
docker compose up -d postgres mongodb redis
```

Optimizer (also needed by the backend tests):

```powershell
cd optimization-service; py -3.12 -m venv .venv; .\.venv\Scripts\pip install -r requirements-dev.txt; .\.venv\Scripts\python -m pytest; cd ..
```

Backend:

```powershell
cd backend; npm ci; npm test; npm run lint; cd ..
```

Frontend:

```powershell
cd frontend; npm ci; npm test; npm run lint; npm run build; cd ..
```

End-to-end, against the running and seeded app:

```powershell
node tests/e2e/smoke.mjs http://localhost:8080
```

## Project layout

```text
backend/               Express API, database migrations, demo seed, tests
frontend/              Sign-in, paramedic, driver and superadmin pages
optimization-service/  Hospital filtering and ranking
scripts/               Road map build
tests/e2e/             End-to-end smoke test
docs/                  Design and reference documents
docker-compose.yml     The whole stack
```

## Limitations

**Routing and location**
- No live traffic or road closures.
- Road routes cover a rectangle around Gujarat. Elsewhere, or if the router is down, a labelled straight-line
  estimate is shown instead.
- GPS works only on `localhost` or over HTTPS, so a phone on your network cannot use it until TLS is set up. The page
  must stay on screen. GPS has been tested with faked positions, not on a moving vehicle.
- Map tiles come from OpenStreetMap's public server, which reveals roughly what area is being viewed and is not meant
  for heavy production use.

**Workflow**
- Hospital answers are typed in by the paramedic; hospitals have no screen of their own.
- An acceptance does not expire until it is withdrawn.
- Invitations are not emailed, and there is no radio, voice or hospital-system integration.

**Deployment**
- Local demo settings only: no HTTPS, no secure cookies, and the app connects to PostgreSQL as a superuser.

## Documentation

| Document | Contents |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | Components and boundaries |
| [API contracts](docs/API_CONTRACTS.md) | Endpoints, payloads and permissions |
| [Database schema](docs/DATABASE_SCHEMA.md) | Tables, collections, indexes and caching |
| [Decisions](docs/DECISIONS.md) | Why things work the way they do |
| [Security](docs/SECURITY.md) | Controls, review findings and open risks |
| [Requirements traceability](docs/REQUIREMENTS_TRACEABILITY.md) | What is built, partial or missing |
