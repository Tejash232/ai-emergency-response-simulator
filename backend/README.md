# Emergency Response Simulator Backend

This is the application-facing Node.js/Express backend. It uses JavaScript ES modules,
Axios, dotenv, CORS, UUIDs, and in-memory session storage. It does not duplicate the Python
AI algorithms or simulation engine. This is an educational synthetic-data project, not a
real dispatch system.

## Architecture and folder structure

```text
backend/
  src/
    app.js
    server.js
    config/config.js
    controllers/          HTTP request handlers
    middleware/           centralized errors and unknown routes
    routes/                simulation and incident routes
    services/              AI HTTP client and in-memory session data
    utils/                 consistent JSON responses
  test/                    Node built-in test suite
  .env.example
  package.json
```

The Express layer validates application requests, stores session metadata and incidents in
memory, and delegates algorithm recommendations to Python. The data is lost when Node restarts.
No database is installed or configured.

## Python integration boundary

The Python service currently exposes stateless `GET /health`, `POST /route/plan`,
`POST /dispatch/assign`, and `POST /hospital/select`. `src/services/aiService.js` uses Axios
to call these exact URLs and checks response shape, timeout, connection failure, and upstream
errors. The Node endpoints in this application currently do not synthesize payloads for those
algorithm endpoints because a session does not yet contain Python-compatible city, fleet,
hospital, tick, or simulation state.

Python does not expose simulation create/start/pause/step/state/metrics operations. Consequently,
`POST /api/simulations` creates an isolated Node-side session record and `GET .../state` returns
that record plus any stored incidents. These are not Python simulation state. The start, pause,
step, and metrics routes exist but return HTTP 501 `SIMULATION_LIFECYCLE_UNAVAILABLE` for a
known session. They do not pretend to advance a simulation. Completing those features requires
Python lifecycle endpoints and a defined session-state contract, plus Node-to-Python calls that
send the exact schemas described by the Python service.

## Install and run

Requires Node.js 20 or newer. From `backend/`:

```sh
npm install
cp .env.example .env
npm test
npm start
```

On PowerShell, replace `cp` with `Copy-Item .env.example .env`. For reload-on-change use
`npm run dev`. The service listens on `http://127.0.0.1:5000` by default.

Run the Python service separately from `ai-service/`:

```sh
uvicorn app.main:app --reload --port 8000
```

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5000` | Express listen port |
| `AI_SERVICE_URL` | `http://127.0.0.1:8000` | Python AI service base URL |
| `NODE_ENV` | `development` | Runtime environment label |
| `AI_SERVICE_TIMEOUT_MS` | `5000` | Axios request timeout |

Actual `.env` files and secrets are ignored by Git.

## API

All success responses use `{"success":true,"message":"...","data":...}`. Errors use
`{"success":false,"error":{"code":"...","message":"..."}}`, optionally with `details`.

### `GET /api/health`

Checks Python `GET /health`; returns backend and AI service status and the Python simulation
disclaimer. If Python is unavailable the endpoint returns 503.

### `POST /api/simulations`

Creates an in-memory session (HTTP 201). Body:

```json
{"name":"Training run","metadata":{"seed":42}}
```

`name` is optional (up to 120 characters); `metadata` is an optional object. Response data
includes a UUID `id`, `status: "created"`, timestamps, empty `incidents`, and an explicit
`integration.lifecycleConnected: false` marker.

### Simulation session endpoints

- `POST /api/simulations/:id/start`
- `POST /api/simulations/:id/pause`
- `POST /api/simulations/:id/step`
- `GET /api/simulations/:id/state`
- `GET /api/simulations/:id/metrics`

For example: `GET /api/simulations/96bd1b13-bdda-4e60-904d-c1c9c23768e7/state` returns the
Node session record, not Python engine state. Lifecycle and metrics calls for existing IDs
return 501 until Python exposes the required operations. Unknown IDs return 404.

### `POST /api/incidents`

Records an incident in memory (HTTP 201). `simulationId` is optional; when present, the
incident is attached to that known Node session.

```json
{
  "simulationId":"96bd1b13-bdda-4e60-904d-c1c9c23768e7",
  "nodeId":12,
  "severity":"HIGH",
  "requiredCapability":"general",
  "description":"Synthetic training incident"
}
```

`nodeId` must be a non-negative integer. Severity is LOW, MEDIUM, HIGH, or CRITICAL;
capability is general, trauma, cardiac, or pediatric. This stores application metadata only;
it does not inject an incident into a Python simulation.

## Errors and tests

Common errors include `INVALID_REQUEST` (400), `SIMULATION_NOT_FOUND` (404),
`ROUTE_NOT_FOUND` (404), `SIMULATION_LIFECYCLE_UNAVAILABLE` (501),
`AI_SERVICE_UNAVAILABLE` (503), `AI_SERVICE_TIMEOUT` (504), and `INTERNAL_ERROR` (500).
Client responses never include stack traces.

Run `npm test` for health, session creation/isolation, invalid IDs, incident validation,
AI connectivity and exact endpoint payloads, AI timeout/unavailability, malformed AI
responses, and centralized error handling.
