# Frontend: React dashboard

React + TypeScript dashboard for the AI Emergency Response & Resource Allocation Simulator.
**SIMULATION ESTIMATE — NOT FOR REAL DISPATCH. All data is synthetic and educational.**

Stack (from the architecture doc): React 18, TypeScript, Vite, Tailwind CSS, Leaflet +
OpenStreetMap tiles, Recharts, Socket.IO client, Vitest + Testing Library.

## Setup (Windows PowerShell)

```powershell
cd frontend
npm install
copy .env.example .env      # optional, defaults work
npm run dev                 # http://localhost:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | Dev server with `/api` and `/socket.io` proxied to the backend |
| `npm run build` | Type-check and build to `dist/` |
| `npm test` | Run the Vitest suite once |
| `npm run typecheck` | TypeScript only |

## Data sources

The browser displays state and sends commands; it never decides assignments itself
when connected to the backend. Pick the source with `VITE_DATA_SOURCE`:

| Value | Behaviour |
|---|---|
| `mock` (default) | In-browser **demo engine** (`src/mock/`) so the UI works before the backend exists. It mirrors the ai-service tick order, synthetic 5x5 grid city, fleet and hospitals. It is for UI development and demos only, not for reportable results. |
| `api` | Node/Express backend over HTTP + Socket.IO. Set `VITE_BACKEND_URL` (dev proxy target, default `http://localhost:4000`) or `VITE_API_BASE_URL` for a different origin in production. |

Both implement the same `SimulationTransport` interface (`src/services/transport.ts`), so
switching needs no UI changes.

## Screens (architecture doc, section 11)

| Route | Screen |
|---|---|
| `/` | Overview: active incidents, available ambulances, hospital occupancy, key metrics, load chart, event log |
| `/map` | Live city map: roads, traffic, closures, incidents, ambulance positions and routes. Click a road to close it or change traffic, click an intersection to place an incident |
| `/incidents` | Incident manager: create incidents, severity, status, waiting time |
| `/fleet` | Fleet: status, assignment, destination, distance, utilization |
| `/hospitals` | Hospitals: capacity, occupancy, capabilities, bed delays |
| `/decisions` | AI decision inspector: chosen ambulance, all candidates with times and rejection reasons, A* route, hospital choice |
| `/evaluation` | Compare policies over the same seeds: mean ± SD charts, summary and per-seed tables |

Start / pause / step / reset and policy + seed selection live in the header on every page.
The header's **Automatic Incident Generation** switch defaults to OFF. OFF runs process only
incidents created by the user; ON enables Python's configured synthetic arrivals on each tick.
The selected value applies when **New run** creates a simulation, is shown as the active run
setting, and is retained by reset. Mock mode follows the same setting.

## Backend contract

Field names follow the ai-service schemas (`ai-service/app/api/schemas.py`); types are in
`src/types/domain.ts` and `src/types/events.ts`. Units: km, km/h, simulated minutes.

### HTTP

| Method + path | Body | Returns |
|---|---|---|
| `POST /api/simulations` | `Partial<SimulationConfig>` (`policy`, `seed`, `automatic_incident_generation`, ...) | `SimulationState` |
| `POST /api/simulations/:id/start` | none | `SimulationState` |
| `POST /api/simulations/:id/pause` | none | `SimulationState` |
| `POST /api/simulations/:id/step` | none | `SimulationState` |
| `POST /api/simulations/:id/reset` | none | `SimulationState` |
| `GET /api/simulations/:id/state` | none | `SimulationState` |
| `GET /api/simulations/:id/metrics` | none | `SimulationMetrics` (same fields as `ai-service/app/simulation/metrics.py`) |
| `POST /api/incidents` | `{ simulation_id, node_id, severity, required_capability }` | `Incident` |
| `PATCH /api/simulations/:id/roads/:roadId` | `{ is_blocked?, traffic_factor? }` | `Road` |
| `POST /api/evaluations` | `{ policies, seeds, ticks }` | `{ request, runs: SimulationMetrics[] }` |

`reset`, `roads/:roadId` and `evaluations` are additions to the doc's API sketch that the
dashboard needs for its reset button, road-closure controls and evaluation page.

Errors: any non-2xx response with `{ "error": <code>, "message"?: <text>, "detail"?: ... }`
is shown to the user. Requests time out after 10 s (120 s for evaluations).

### Socket.IO

After connecting, the client emits `simulation:join { simulation_id }` (and
`simulation:leave` on unmount). It listens for:

| Event | Payload |
|---|---|
| `simulation:state` | `{ simulation_id, state: SimulationState }` |
| `simulation:tick` | `{ simulation_id, tick, time_min, status, events? }` |
| `incident:created`, `incident:updated` | `{ simulation_id, incident: Incident }` |
| `ambulance:updated` | `{ simulation_id, ambulance: Ambulance }` |
| `road:updated` | `{ simulation_id, road: Road }` |
| `hospital:updated` | `{ simulation_id, hospital: Hospital }` |
| `dispatch:decision` | `{ simulation_id, decision: DispatchDecision }` |
| `simulation:error` | `{ simulation_id, error: { code, message } }` |

Sending `simulation:state` every tick is enough; the incremental events are optional
optimisations.

## Structure

```
src/
  components/
    charts/      Live load and per-severity charts, policy comparison chart
    common/      Card, StatCard, Badge, Button, Meter, Table
    controls/    Start / pause / step / reset, policy + seed
    layout/      App shell, navigation, disclaimer, connection status
    map/         Leaflet city map
    panels/      Incident form/table, fleet, hospitals, decision inspector, event log, metrics
  context/       SimulationProvider (state + commands) and the update reducer
  hooks/         useSimulation, useEntityMaps, useMetrics
  lib/           A* routing, evaluation stats, formatting, map projection
  mock/          Demo engine, dispatch policies, synthetic scenario, seeded RNG
  pages/         One file per screen
  services/      HTTP client, ApiTransport (HTTP + Socket.IO), MockTransport
  types/         Domain and socket event types
```

## Limitations

- The map draws the synthetic km grid at an arbitrary location (`VITE_MAP_ORIGIN`) over
  OpenStreetMap tiles purely for visual context; the basemap can be switched off. Real
  streets under the grid have no meaning in the simulation.
- In demo mode, state lives in memory: reloading the page starts a new run. The demo's
  `optimal` policy is a small exhaustive search standing in for the ai-service Hungarian
  solver, and hospital bed-wait minutes are not tracked.
- The Leaflet map is not covered by unit tests (jsdom has no layout engine); it was checked
  manually in the browser.
