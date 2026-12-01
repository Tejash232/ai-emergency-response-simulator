# AI Emergency Response Simulator: AI service

This Python service is a synthetic educational simulation focused on ambulance dispatch and
hospital selection. It is not a real emergency dispatch system. API outputs include the
disclaimer: `SIMULATION ESTIMATE — NOT FOR REAL DISPATCH. Simulation estimate on synthetic data.`
The Express backend and React frontend connect to this service over HTTP and Socket.IO.

## Setup and commands

From this directory in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m pytest -q
uvicorn app.main:app --reload --port 8000
```

The API docs are at `http://127.0.0.1:8000/docs`. Run a normal simulation with:

```powershell
python -m app.simulation.console --seed 42 --ticks 120 --policy baseline
```

Run a surge and compare all policies over seeds with:

```powershell
python -m app.simulation.console --seed 42 --ticks 120 --surge-count 12 --surge-tick 20 --surge-window 3 --events
python -m app.simulation.evaluate --seeds 20 --ticks 240 --surge-count 12 --surge-tick 20 --surge-window 3
```

## Existing algorithms and simulation

- `models/`: ambulance, incident, hospital, road and node entities; a directed NetworkX graph.
- `algorithms/`: heap based A* travel time routing; severity and waiting time greedy dispatch;
  Hungarian global assignment; nearest and random comparison policies; capability, capacity
  and travel time based hospital recommendation.
- `simulation/`: seeded synthetic 5x5 city, deterministic tick engine, scripted and stochastic
  incidents, hospital bed tracking, mission events, metrics and multi seed evaluation.
- 1 tick is 1 simulated minute by default. Travel time is `distance_km / speed_limit_kmh * 60`
  multiplied by the road traffic factor. Blocked roads are excluded from routes.
- A route update occurs only when a road cost or closure changes, and at a node boundary. An
  ambulance completes its current road using the time and distance already in progress, then
  plans from its current node to the existing mission destination. Mission phase and assignment
  are retained. An unreachable destination leaves the ambulance waiting at its current node and
  records `route_unreachable`; it retries after a later routing change. It does not invent a path.
- A surge is a reproducible batch. `surge_incident_count` sets its size, `surge_arrival_tick`
  sets its first tick, `surge_arrival_window_ticks` spreads it over a window (default 1 means
  simultaneous), and `surge_severity_weights` are weights for LOW, MEDIUM, HIGH, CRITICAL.
  Surge entity generation uses `seed + 17`; the default count is zero, preserving the old
  scenario. Regular incidents and traffic retain their independent seeded streams.
- Policy evaluation runs every policy against identical seeds/configuration. The defaults
  include greedy (`baseline`), Hungarian (`optimal`), `nearest`, and `random`; results show
  mean and sample standard deviation across seeds. Response metrics cover only incidents
  reached by an ambulance. `unserved` is expired plus pending incidents at run end; severity
  points sum severity for those same never-reached incidents. Empty response samples are `n/a`.
  Distance sums movement in km; utilization is mean ambulance busy minutes divided by elapsed
  simulation minutes. Hospital wait and occupancy are reported too. No policy superiority is
  asserted by this documentation.

## Stateless API

Every request supplies its graph and state. The service returns recommendations and does not
own caller state. `GET /health` returns `status`, `service`, and `disclaimer`.

### `POST /route/plan`

Request: `city` (`nodes[]`: `id`, `x`, `y`, optional `label`; `roads[]`: `id`, `from_node`,
`to_node`, `distance`, `speed_limit`, optional `traffic_factor`, optional `is_blocked`),
`from_node`, `to_node`. Coordinates and distance are km, speed is km/h.

Response: `found`, `path[]`, `steps[]` (`road_id`, `from_node`, `to_node`, `distance`,
`time_min`), nullable `total_time_min` and `total_distance`, `nodes_expanded`, `explanation`,
`disclaimer`. Unreachable is HTTP 200 with `found: false`, empty path and steps, and null totals.

### `POST /dispatch/assign`

Request: same `city`; `policy` is `baseline` (default greedy) or `optimal`; `current_tick`;
`ambulances[]` (`id`, `current_node_id`, optional enum `status`, optional `capability`);
`incidents[]` (`id`, `node_id`, `severity`, `created_at`, optional `status`, optional
`required_capability`). Severity accepts LOW, MEDIUM, HIGH, CRITICAL (case insensitive), and
capability accepts general/trauma/cardiac/pediatric.

Response: `policy`, `current_tick`, `decisions[]` (`incident_id`, nullable `ambulance_id`,
nullable `response_time_min`, nullable `route` with `path`, `steps`, `total_time_min`,
`total_distance`, `candidates[]`, `explanation`), and `disclaimer`. Each ambulance and incident
can be assigned at most once per recommendation.

### `POST /hospital/select`

Request: same `city`; `from_node`; optional `required_capability`; `hospitals[]` with `id`,
`node_id`, `name`, `total_capacity`, optional `occupied_capacity`, and optional
`supported_categories` (defaults to general).

Response: nullable `hospital_id`, nullable `travel_time_min`, nullable `route` in the route shape
above, `candidates[]` (`hospital_id`, nullable `travel_time_min`, `note`), `explanation`, and
`disclaimer`. This is a recommendation only; it never reserves capacity.

Invalid request bodies and invalid graph/entity relationships return HTTP 422. The body is
`{"error":"invalid_request"|"invalid_city"|"unknown_node"|"duplicate_id","detail":...}`.
OpenAPI is generated from the same Pydantic request and response models.

## Stateful lifecycle API

The lifecycle API wraps the same `Simulation` engine used by the console and evaluator. Python
owns a process-local, UUID-keyed session registry; Node forwards lifecycle operations and does
not implement a second engine. `POST /simulations` creates a serialized state and accepts
`automatic_incident_generation` (false by default for API-created sessions). When off, Python
skips random and scheduled surge arrivals on each tick while continuing to dispatch manually
added incidents. When on, existing configured generation logic runs each tick. Reset rebuilds
the engine from the stored configuration and preserves this setting. The
`/simulations/{id}/start`, `/pause`, `/step`, and `/reset` operations control that engine;
`GET /simulations/{id}/state` and `/metrics` return snapshots. The API also accepts incidents,
road traffic or closure updates, and policy evaluations. Exact schemas are documented in
`/docs` and `app/api/schemas.py`.

Sessions are held in memory and disappear when Python restarts. Start the service from
`ai-service/` with `uvicorn app.main:app --reload --port 8000`, then run the backend from
`backend/`.

## Limitations

- Ambulance and hospital workflows only; fire and police response are not implemented.
- City, entities and incident generation are synthetic; results are not operational guidance.
- Busy time/utilization are recorded at tick granularity. Route changes apply at road boundaries.
- Hungarian tie breaking may depend on SciPy versions when multiple assignments have equal cost.
- Lifecycle sessions are in-memory and intended for development and demonstrations, not
  durable or multi-worker production deployment.
