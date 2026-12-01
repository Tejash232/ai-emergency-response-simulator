"""Evaluation metrics computed from a finished (or running) simulation.

All values are simulation estimates on synthetic data. Response-time statistics cover
only incidents an ambulance actually reached, so always read them next to `served` and
`unserved`: a policy that ignores hard incidents can look faster than it is.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

from app.models.entities import IncidentStatus
from app.simulation.engine import Simulation

EPS = 1e-9


def percentile(values: list[float], q: float) -> float | None:
    """q-th percentile (0-100) with linear interpolation; None for an empty list."""
    if not values:
        return None
    return float(np.percentile(values, q))


@dataclass
class SimulationMetrics:
    policy: str
    seed: int
    simulated_minutes: float
    incidents_total: int
    served: int  # an ambulance reached the incident
    resolved: int  # patient handed over at a hospital
    unserved: int  # never reached: expired + still pending
    expired: int  # status UNASSIGNED (timed out waiting)
    still_pending: int  # waiting at the end of the run
    mean_response_min: float | None
    median_response_min: float | None
    p95_response_min: float | None
    max_response_min: float | None
    mean_response_by_severity: dict[str, float]
    total_distance_km: float
    distance_by_ambulance_km: dict[int, float]
    mean_utilization: float  # busy time / elapsed time, averaged over the fleet
    utilization_by_ambulance: dict[int, float]
    hospital_delayed_missions: int  # ambulances that waited on scene for a hospital bed
    hospital_wait_min_total: float
    hospital_occupancy_ratio: float | None  # beds used / total beds at the end of the run
    disclaimer: str = "SIMULATION ESTIMATE — NOT FOR REAL DISPATCH. Simulation estimate on synthetic data."

    def to_dict(self) -> dict:
        return asdict(self)


def _hospital_waits(sim: Simulation) -> tuple[int, float]:
    """Pair scene_complete with transport_started per ambulance to find bed-waiting time."""
    scene_done: dict[int, float] = {}
    delayed, total = 0, 0.0
    for e in sim.events:
        if e.event_type == "scene_complete" and e.entity_id is not None:
            scene_done[e.entity_id] = e.time_min
        elif e.event_type == "transport_started" and e.entity_id in scene_done:
            wait = e.time_min - scene_done.pop(e.entity_id)
            if wait > EPS:
                delayed += 1
                total += wait
    for started in scene_done.values():  # still waiting when the run ended
        wait = sim.time_min - started
        if wait > EPS:
            delayed += 1
            total += wait
    return delayed, total


def compute_metrics(sim: Simulation) -> SimulationMetrics:
    elapsed = sim.time_min
    times = list(sim.response_times_min.values())

    by_severity: dict[str, list[float]] = {}
    for inc in sim.incidents:
        if inc.id in sim.response_times_min:
            by_severity.setdefault(inc.severity.name, []).append(sim.response_times_min[inc.id])

    utilization = {
        amb_id: (min(1.0, busy / elapsed) if elapsed > EPS else 0.0)
        for amb_id, busy in sim.ambulance_busy_min.items()
    }
    delayed, wait_total = _hospital_waits(sim)
    total_beds = sum(h.total_capacity for h in sim.hospitals)
    used_beds = sum(h.occupied_capacity for h in sim.hospitals)
    expired = sum(1 for i in sim.incidents if i.status == IncidentStatus.UNASSIGNED)
    pending = sum(1 for i in sim.incidents if i.status == IncidentStatus.PENDING)

    return SimulationMetrics(
        policy=sim.config.policy,
        seed=sim.config.seed,
        simulated_minutes=elapsed,
        incidents_total=len(sim.incidents),
        served=len(times),
        resolved=sum(1 for i in sim.incidents if i.status == IncidentStatus.RESOLVED),
        unserved=expired + pending,
        expired=expired,
        still_pending=pending,
        mean_response_min=float(np.mean(times)) if times else None,
        median_response_min=percentile(times, 50),
        p95_response_min=percentile(times, 95),
        max_response_min=max(times) if times else None,
        mean_response_by_severity={k: float(np.mean(v)) for k, v in sorted(by_severity.items())},
        total_distance_km=sum(sim.ambulance_distance_km.values()),
        distance_by_ambulance_km=dict(sim.ambulance_distance_km),
        mean_utilization=float(np.mean(list(utilization.values()))) if utilization else 0.0,
        utilization_by_ambulance=utilization,
        hospital_delayed_missions=delayed,
        hospital_wait_min_total=wait_total,
        hospital_occupancy_ratio=(used_beds / total_beds) if total_beds else None,
    )
