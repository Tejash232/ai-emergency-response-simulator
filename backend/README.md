# Emergency Response Simulator Backend

The Node.js/Express backend provides the application API and Socket.IO transport. Python owns
the simulation state and all dispatch, routing, hospital selection, and evaluation algorithms.
All inputs and results use synthetic educational data. **SIMULATION ESTIMATE — NOT FOR REAL
DISPATCH.**

## Architecture

```text
backend/src/
  app.js, server.js             Express app and HTTP/Socket.IO startup
  config/config.js              environment configuration
  controllers/                  request handlers
  middleware/                   async wrapper, errors, unknown routes
  routes/                       HTTP route declarations
  services/                     Axios Python client and session orchestration
  socket.js                     simulation room join/leave handlers
  utils/response.js             consistent success/error envelopes
backend/test/                   Node test suite
```

Node keeps a UUID-indexed in-memory registry for session ownership and Socket.IO room
membership. It does not calculate or store authoritative simulation state. Each state-changing
request is forwarded to the Python lifecycle API; background running sessions are advanced by
periodic Python `/simulations/:id/step` calls. Restarting either process loses active sessions.

## Install and run

Requires Node.js 20 or newer. In PowerShell, open separate terminals:

```powershell
cd ai-service
..\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8000
```

If the Python virtual environment does not exist, create it and install `requirements.txt` first.

```powershell
cd backend
npm install
Copy-Item .env.example .env
npm test
npm start
```

The backend listens on `http://127.0.0.1:4000` by default. `npm run dev` enables reload.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | Express listen port |
| `AI_SERVICE_URL` | `http://127.0.0.1:8000` | Python service base URL |
| `AI_SERVICE_TIMEOUT_MS` | `5000` | Normal Python request timeout |
| `SIMULATION_TICK_INTERVAL_MS` | `1000` | Interval for Python ticks while a session is running |
| `NODE_ENV` | `development` | Runtime mode |

Copy `.env.example` for local configuration. Actual `.env` files and secrets are ignored.

## HTTP API

Success responses use `{"success":true,"message":"...","data":...}`. Errors use
`{"success":false,"error":{"code":"...","message":"..."}}` (and may include `details`).

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Backend and Python health check |
| `POST /api/simulations` | Create a Python-owned simulation; optional `policy`, `seed`, `automatic_incident_generation`, `scenario_id`, `max_ticks` configuration (automatic generation defaults off) |
| `POST /api/simulations/:id/start` | Start periodic Python stepping |
| `POST /api/simulations/:id/pause` | Pause the Python session |
| `POST /api/simulations/:id/step` | Advance exactly one Python tick |
| `POST /api/simulations/:id/reset` | Reset the Python session |
| `GET /api/simulations/:id/state` | Full authoritative state |
| `GET /api/simulations/:id/metrics` | Current Python metrics |
| `POST /api/incidents` | Add an incident to a simulation |
| `PATCH /api/simulations/:id/roads/:roadId` | Change traffic factor or block status |
| `POST /api/evaluations` | Compare policies over requested seeds and ticks |

Example create request:

```json
{"policy":"baseline","seed":42,"max_ticks":240}
```

Example incident request:

```json
{"simulation_id":"<simulation UUID>","node_id":12,"severity":"HIGH","required_capability":"general"}
```

Example road update:

```json
{"traffic_factor":1.5,"is_blocked":false}
```

The response data for simulation endpoints follows the frontend `SimulationState`,
`SimulationMetrics`, `Incident`, and `Road` interfaces. Invalid data returns 400/422, unknown
simulation or road IDs return 404, upstream unavailability returns 503, timeout returns 504,
and malformed Python responses return 502. Stack traces are never sent to clients.

## Node-to-Python communication

`src/services/aiService.js` uses Axios and validates response shapes. It supports the existing
stateless `GET /health`, `POST /route/plan`, `POST /dispatch/assign`, and `POST /hospital/select`
contracts, plus the lifecycle endpoints implemented in `ai-service/app/api/simulation_routes.py`:
create, start, pause, step, reset, state, metrics, incident, road update, and evaluation.
Python remains the source of truth; Node relays validated requests and response data and emits
Socket.IO notifications to the matching simulation room.

Socket clients emit `simulation:join` / `simulation:leave` with `{ "simulation_id": "..." }`.
The server publishes state, tick, incident, road, ambulance, hospital, dispatch, and error
events scoped to that simulation room. The frontend's API data source consumes these events.

## Tests

Run `npm test` for request validation, lifecycle proxying, simulation isolation, incident/road
operations, AI connectivity and malformed responses, centralized errors, and Socket.IO room
scoping. The Python lifecycle contract is tested separately with `pytest` under `ai-service/`.
