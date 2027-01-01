# Agent protocol

## Ownership (exclusive)
| Agent | Owns |
|---|---|
| architect (orchestrator) | docs/ |
| database | backend/src/config, models, repositories; backend/migrations; backend/scripts; backend/package.json (initial) |
| backend (includes security implementation) | backend/src/{services,controllers,routes,middlewares,validators,utils,constants,jobs,app.js,server.js}, backend/tests |
| optimization | optimization-service/ |
| frontend | frontend/ (plain HTML/CSS/JavaScript, see DECISIONS C4) |
| devops (orchestrator) | docker-compose.yml, */Dockerfile, .env.example, README.md, root config |
| security, qa | read-only review; report findings, do not edit |

## Task graph
architect -> {database, optimization, frontend} ; database -> backend ; {backend, optimization, frontend} ->
devops integration -> {security, qa} -> fixes -> verification.

No git repository exists, so worktrees are not used; exclusive directories prevent collisions.

## Rules for every agent
Read ARCHITECTURE, DATABASE_SCHEMA, API_CONTRACTS, DECISIONS. Follow them; if a contract is wrong or
impossible, say so in the report instead of silently diverging. No TypeScript, no PostGIS, no extra databases.
Report: files changed, tests actually run with results, blockers.
