"""Synthetic scenario helpers: default fleet, hospitals, incident and traffic generators.

Generators own their private random streams and never read simulation state, so two
policies run on the same seed see exactly the same incidents and traffic.
"""
from __future__ import annotations

import random
from dataclasses import dataclass

from app.models.city_graph import CityGraph
from app.models.entities import Ambulance, Capability, Hospital, Severity


def default_fleet() -> list[Ambulance]:
    """Five synthetic ambulances on the 5x5 grid: three general, two trauma-capable."""
    return [
        Ambulance(1, 0),
        Ambulance(2, 4),
        Ambulance(3, 20),
        Ambulance(4, 24, capability=Capability.TRAUMA),
        Ambulance(5, 12, capability=Capability.TRAUMA),
    ]


def default_hospitals() -> list[Hospital]:
    """Three synthetic hospitals with different capabilities and capacities."""
    both = frozenset({Capability.GENERAL, Capability.TRAUMA})
    return [
        Hospital(1, 6, "Synthetic Central", 5, 0, both),
        Hospital(2, 18, "Synthetic South", 4, 0, both),
        Hospital(3, 10, "Synthetic West Clinic", 3, 0, frozenset({Capability.GENERAL})),
    ]


@dataclass(frozen=True)
class IncidentSpec:
    node_id: int
    severity: Severity
    capability: Capability


class IncidentGenerator:
    """Seeded synthetic incident stream (at most one new incident per tick)."""

    def __init__(self, node_ids: list[int], seed: int, probability: float) -> None:
        self._rng = random.Random(seed)
        self._node_ids = list(node_ids)
        self._probability = probability

    def maybe_create(self) -> IncidentSpec | None:
        if self._rng.random() >= self._probability:
            return None
        node_id = self._rng.choice(self._node_ids)
        severity = self._rng.choices(list(Severity), weights=[4, 3, 2, 1])[0]
        capability = self._rng.choices(
            [Capability.GENERAL, Capability.TRAUMA], weights=[8, 2])[0]
        return IncidentSpec(node_id, severity, capability)


def generate_surge(
    node_ids: list[int], seed: int, incident_count: int,
    severity_weights: tuple[int, int, int, int] = (4, 3, 2, 1),
) -> list[IncidentSpec]:
    """Create a deterministic batch of simultaneous synthetic incidents."""
    if incident_count < 0:
        raise ValueError("surge incident_count must be non-negative")
    if not node_ids:
        if incident_count:
            raise ValueError("surge requires at least one city node")
        return []
    if len(severity_weights) != len(Severity) or any(w < 0 for w in severity_weights) or not any(severity_weights):
        raise ValueError("severity_weights must contain four non-negative values with a positive sum")
    rng = random.Random(seed)
    severities = list(Severity)
    return [
        IncidentSpec(
            rng.choice(node_ids),
            rng.choices(severities, weights=severity_weights, k=1)[0],
            rng.choices([Capability.GENERAL, Capability.TRAUMA], weights=[8, 2], k=1)[0],
        )
        for _ in range(incident_count)
    ]


class TrafficModel:
    """Seeded random traffic changes: one road gets a new traffic factor now and then."""

    FACTORS = (1.0, 1.5, 2.0, 3.0)

    def __init__(self, seed: int, probability: float) -> None:
        self._rng = random.Random(seed)
        self._probability = probability

    def maybe_change(self, city: CityGraph) -> tuple[int, float] | None:
        if self._rng.random() >= self._probability:
            return None
        roads = city.roads
        road = roads[self._rng.randrange(len(roads))]
        factor = self._rng.choice(self.FACTORS)
        city.set_traffic_factor(road.id, factor)
        return road.id, factor
