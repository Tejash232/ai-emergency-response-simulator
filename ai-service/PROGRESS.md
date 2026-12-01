# AI service progress

All behavior described here is a synthetic educational simulation, not a real dispatch
system. Scope is ambulances and hospitals. Frontend/backend integration is not included and
will happen later.

## Implemented

- Python 3.12 FastAPI service with Pydantic validation and OpenAPI generated from live models.
- NetworkX directed city graph; road travel time is `distance / speed * 60 * traffic_factor`.
  Blocked roads cannot be traversed. A* is verified against Dijkstra in tests.
- Greedy, Hungarian, nearest only, and random dispatch policies with duplicate assignment
  prevention. Hospital selection filters capability, remaining capacity, reachability, then
  chooses shortest travel time.
- Deterministic tick simulation, mission phases, incident timeout, hospital bed reservation and
  discharge, event log, travel distance, response time, utilization and hospital wait metrics.
- Active missions replan after road cost/closure changes at a node boundary. Current edge
  progress, distance, mission phase and assignment remain intact. An unreachable destination
  leaves the ambulance waiting and emits `route_unreachable`; a later road change retries.
- Configurable seeded surge scenario. Default surge size is zero. Console options are
  `--surge-count`, `--surge-tick`, and `--surge-window`; Python configuration also supports
  severity weights. Evaluation passes the same surge configuration and seed to each policy.
- Multi-seed evaluation reports mean and sample standard deviation, paired comparisons,
  average and P95 response time, unserved incidents, total distance, fleet utilization, and
  hospital wait/occupancy. Response statistics count reached incidents only; unserved counts
  expired plus still-pending incidents. Empty response values print as `n/a`.
- Stateless FastAPI endpoints: `GET /health`, `POST /route/plan`, `POST /dispatch/assign`,
  and `POST /hospital/select`. Hospital selection returns a recommendation without reserving.
- Default scenario and random incident/traffic behavior remain unchanged when surge is omitted.

## Running

From `ai-service/`:

```powershell
python -m pytest -q
uvicorn app.main:app --reload --port 8000
python -m app.simulation.console --seed 42 --ticks 120 --policy baseline
python -m app.simulation.console --seed 42 --ticks 120 --surge-count 12 --surge-tick 20 --surge-window 3
python -m app.simulation.evaluate --seeds 20 --ticks 240 --surge-count 12 --surge-tick 20 --surge-window 3
```

Exact API field shapes and units are maintained in `README.md`, Pydantic models under
`app/api/schemas.py`, and the generated `/openapi.json` document.

## Known limitations and decisions

- The route is replanned only at road boundaries so an in-progress segment is never undone.
- Fleet utilization uses tick-level busy accounting.
- The evaluator describes measured outputs and does not assert that Hungarian is superior.
- `/hospital/select` is stateless; callers own state and any later bed reservation.
- No backend endpoints, frontend changes, backend integration, fire/police workflows, genetic
  algorithms, or reinforcement learning are included.

## Verification history

- Before this work: `166 passed` on the existing suite.
- After this work: `176 passed` (`python -m pytest -q`). FastAPI health startup and OpenAPI
  generation returned HTTP 200; Python syntax compilation completed successfully.
