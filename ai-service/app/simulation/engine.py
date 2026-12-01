"""Deterministic tick-based emergency simulation.

One tick = `tick_minutes` simulated minutes (default 1). Per tick, in this order:
release due discharges -> generate incident -> change traffic -> dispatch (the configured
policy) -> expire stale unassigned incidents -> track busy time -> advance every mission.

Traffic and closures replan active missions at road boundaries. All outputs are synthetic
simulation estimates.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from enum import Enum

from app.algorithms.assignment import dispatch_optimal
from app.algorithms.astar import RouteStep, astar
from app.algorithms.baselines import dispatch_nearest, dispatch_random
from app.algorithms.dispatch import DispatchDecision, apply_decisions, dispatch_baseline
from app.algorithms.hospital import HospitalDecision, release_bed, reserve_bed, select_hospital
from app.models.city_graph import CityGraph
from app.models.entities import (
    Ambulance, AmbulanceStatus, Capability, Hospital, Incident, IncidentStatus, Severity,
)
from app.simulation.events import SimEvent
from app.simulation.scenario import IncidentGenerator, TrafficModel, generate_surge

EPS = 1e-9
POLICIES = ("baseline", "optimal", "nearest", "random")


@dataclass
class SimulationConfig:
    seed: int = 0
    tick_minutes: float = 1.0
    incident_probability: float = 0.25
    # The application API defaults this off; console/evaluation callers retain prior behavior.
    automatic_incident_generation: bool = True
    traffic_change_probability: float = 0.3
    scene_service_min: float = 8.0
    handover_min: float = 5.0
    patient_stay_min: float = 60.0
    incident_timeout_ticks: int = 30
    policy: str = "baseline"
    max_ticks: int | None = 240
    surge_incident_count: int = 0
    surge_arrival_tick: int = 0
    surge_arrival_window_ticks: int = 1
    surge_severity_weights: tuple[int, int, int, int] = (4, 3, 2, 1)

    def __post_init__(self) -> None:
        if self.policy not in POLICIES:
            raise ValueError(f"policy must be one of {POLICIES}")
        if self.tick_minutes <= 0:
            raise ValueError("tick_minutes must be positive")
        if self.max_ticks is not None and self.max_ticks < 1:
            raise ValueError("max_ticks must be positive when configured")
        if self.surge_incident_count < 0 or self.surge_arrival_tick < 0:
            raise ValueError("surge count and arrival tick must be non-negative")
        if self.surge_arrival_window_ticks < 1:
            raise ValueError("surge_arrival_window_ticks must be at least 1")
        if len(self.surge_severity_weights) != len(Severity) or any(
            w < 0 for w in self.surge_severity_weights
        ) or (self.surge_incident_count and not any(self.surge_severity_weights)):
            raise ValueError("surge_severity_weights must contain four non-negative values and a positive sum")
        for p in (self.incident_probability, self.traffic_change_probability):
            if not 0.0 <= p <= 1.0:
                raise ValueError("probabilities must be between 0 and 1")


class Phase(str, Enum):
    TO_INCIDENT = "TO_INCIDENT"
    ON_SCENE = "ON_SCENE"
    WAITING = "WAITING_FOR_HOSPITAL"
    TO_HOSPITAL = "TO_HOSPITAL"
    HANDOVER = "HANDOVER"


@dataclass
class Mission:
    ambulance_id: int
    incident_id: int
    phase: Phase = Phase.TO_INCIDENT
    steps: list[RouteStep] = field(default_factory=list)
    step_index: int = 0
    step_left: float = 0.0  # minutes left on the current road step
    timer_left: float = 0.0  # minutes left on scene / handover
    hospital_id: int | None = None
    route_revision: int = 0
    route_unreachable: bool = False

    def load_route(self, steps: list[RouteStep]) -> None:
        self.steps = list(steps)
        self.step_index = 0
        self.step_left = self.steps[0].minutes if self.steps else 0.0


class Simulation:
    def __init__(
        self,
        city: CityGraph,
        ambulances: list[Ambulance],
        hospitals: list[Hospital],
        config: SimulationConfig | None = None,
    ) -> None:
        self.city = city
        self.ambulances = ambulances
        self.hospitals = hospitals
        self.config = config or SimulationConfig()
        self.incidents: list[Incident] = []
        self.tick = 0
        self.events: list[SimEvent] = []
        self.missions: dict[int, Mission] = {}
        self.dispatch_decisions: list[tuple[int, str, DispatchDecision]] = []
        self.hospital_decisions: dict[int, HospitalDecision] = {}
        self.response_times_min: dict[int, float] = {}
        self.ambulance_distance_km: dict[int, float] = {a.id: 0.0 for a in ambulances}
        self.ambulance_busy_min: dict[int, float] = {a.id: 0.0 for a in ambulances}
        self._amb = {a.id: a for a in ambulances}
        self._inc: dict[int, Incident] = {}
        self._next_incident_id = 1
        self._surge = generate_surge(
            [n.id for n in city.nodes], self.config.seed + 17,
            self.config.surge_incident_count, self.config.surge_severity_weights,
        )
        self._discharges: list[tuple[float, int]] = []
        self._generator = IncidentGenerator(
            [n.id for n in city.nodes], self.config.seed, self.config.incident_probability)
        self._traffic = TrafficModel(self.config.seed + 1, self.config.traffic_change_probability)
        self._policy_rng = random.Random(self.config.seed + 2)  # used only by the random policy

    # ---- public API ---------------------------------------------------
    @property
    def time_min(self) -> float:
        return self.tick * self.config.tick_minutes

    @property
    def has_active_work(self) -> bool:
        active_statuses = {
            IncidentStatus.PENDING,
            IncidentStatus.ASSIGNED,
            IncidentStatus.EN_ROUTE,
            IncidentStatus.ARRIVED,
            IncidentStatus.TRANSPORTING,
        }
        return bool(self.missions) or any(inc.status in active_statuses for inc in self.incidents)

    def add_incident(
        self, node_id: int, severity: Severity, capability: Capability = Capability.GENERAL,
    ) -> Incident:
        try:
            self.city.node(node_id)
        except KeyError:
            raise ValueError(f"unknown node id {node_id}") from None
        inc = Incident(self._next_incident_id, node_id, severity, self.tick, capability)
        self._next_incident_id += 1
        self.incidents.append(inc)
        self._inc[inc.id] = inc
        self._log("incident_created", inc.id,
                  f"{severity.name} {capability.value} incident at node {node_id}")
        return inc

    def update_road(
        self, road_id: int, *, is_blocked: bool | None = None,
        traffic_factor: float | None = None,
    ):
        try:
            road = self.city.road(road_id)
        except KeyError:
            raise ValueError(f"unknown road id {road_id}") from None
        if is_blocked is not None:
            self.city.set_blocked(road_id, is_blocked)
        if traffic_factor is not None:
            self.city.set_traffic_factor(road_id, traffic_factor)
        self._log("road_updated", road.id,
                  f"road {road.id}: {'blocked' if road.is_blocked else 'open'}, "
                  f"traffic factor {road.traffic_factor}")
        return road

    def step(self) -> None:
        self._release_discharges()
        if self.config.automatic_incident_generation:
            spec = self._generator.maybe_create()
            if spec is not None:
                self.add_incident(spec.node_id, spec.severity, spec.capability)
            surge_tick = self.tick - self.config.surge_arrival_tick
            if 0 <= surge_tick < self.config.surge_arrival_window_ticks and self._surge:
                start = self.config.surge_incident_count * surge_tick // self.config.surge_arrival_window_ticks
                end = self.config.surge_incident_count * (surge_tick + 1) // self.config.surge_arrival_window_ticks
                for surge_spec in self._surge[start:end]:
                    self.add_incident(surge_spec.node_id, surge_spec.severity, surge_spec.capability)
        # Traffic is part of an active response scenario. Keep idle city state stable.
        if self.has_active_work:
            change = self._traffic.maybe_change(self.city)
            if change is not None:
                self._log("traffic_changed", change[0], f"road {change[0]} traffic factor {change[1]}")
        self._dispatch()
        # Give newly available ambulances a chance to take waiting work before expiry.
        self._expire_incidents()
        for amb in self.ambulances:
            if amb.status != AmbulanceStatus.AVAILABLE:
                self.ambulance_busy_min[amb.id] += self.config.tick_minutes
        for amb_id in sorted(self.missions):
            self._advance(amb_id)
        self.tick += 1

    def run(self, ticks: int) -> None:
        for _ in range(ticks):
            self.step()

    def status_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for inc in self.incidents:
            counts[inc.status.value] = counts.get(inc.status.value, 0) + 1
        return counts

    # ---- tick phases --------------------------------------------------
    def _log(self, event_type: str, entity_id: int | None, detail: str, at: float | None = None) -> None:
        self.events.append(SimEvent(
            self.tick, self.time_min if at is None else at, event_type, entity_id, detail))

    def _release_discharges(self) -> None:
        due = sorted(d for d in self._discharges if d[0] <= self.time_min + EPS)
        self._discharges = [d for d in self._discharges if d[0] > self.time_min + EPS]
        for at, hospital_id in due:
            release_bed(hospital_id, self.hospitals)
            self._log("patient_discharged", hospital_id, f"hospital {hospital_id} bed released")

    def _expire_incidents(self) -> None:
        for inc in self.incidents:
            if (inc.status == IncidentStatus.PENDING
                    and inc.waiting_time(self.tick) > self.config.incident_timeout_ticks
                    and any(amb.is_available for amb in self.ambulances)):
                inc.status = IncidentStatus.UNASSIGNED
                self._log("incident_unassigned", inc.id,
                          f"no ambulance within {self.config.incident_timeout_ticks} ticks")

    def _dispatch(self) -> None:
        if not any(i.status == IncidentStatus.PENDING for i in self.incidents):
            return
        args = (self.city, self.incidents, self.ambulances, self.tick)
        if self.config.policy == "baseline":
            decisions = dispatch_baseline(*args)
        elif self.config.policy == "optimal":
            decisions = dispatch_optimal(*args)
        elif self.config.policy == "nearest":
            decisions = dispatch_nearest(*args)
        else:
            decisions = dispatch_random(*args, self._policy_rng)
        apply_decisions(decisions, self.incidents, self.ambulances)
        self.dispatch_decisions.extend((self.tick, self.config.policy, d) for d in decisions)
        self.dispatch_decisions = self.dispatch_decisions[-100:]
        for d in decisions:
            if d.ambulance_id is None or d.route is None:
                continue
            mission = Mission(d.ambulance_id, d.incident_id)
            mission.load_route(d.route.steps)
            mission.route_revision = self.city.routing_revision
            self.missions[d.ambulance_id] = mission
            self._inc[d.incident_id].status = IncidentStatus.EN_ROUTE
            self._log("ambulance_dispatched", d.ambulance_id, d.explanation)

    # ---- mission movement ---------------------------------------------
    def _advance(self, amb_id: int) -> None:
        m = self.missions[amb_id]
        amb = self._amb[amb_id]
        inc = self._inc[m.incident_id]
        budget = self.config.tick_minutes
        clock = self.time_min
        while True:
            if m.phase in (Phase.TO_INCIDENT, Phase.TO_HOSPITAL):
                if self.city.routing_revision != m.route_revision and self._at_route_node(m):
                    self._recalculate_route(m, amb, inc)
                if m.step_index >= len(m.steps):
                    if m.route_unreachable:
                        return
                    self._arrive(m, amb, inc, clock)
                    continue
                if budget <= EPS:
                    return
                step = m.steps[m.step_index]
                used = min(budget, m.step_left)
                m.step_left -= used
                budget -= used
                clock += used
                self.ambulance_distance_km[amb.id] += step.distance_km * used / step.minutes
                if m.step_left <= EPS:
                    amb.current_node_id = step.to_node
                    m.step_index += 1
                    if m.step_index < len(m.steps):
                        m.step_left = m.steps[m.step_index].minutes
            elif m.phase == Phase.WAITING:
                if self._start_transport(m, amb, inc, clock):
                    continue
                return
            else:  # ON_SCENE or HANDOVER
                used = min(budget, m.timer_left)
                m.timer_left -= used
                budget -= used
                clock += used
                if m.timer_left > EPS:
                    return
                if m.phase == Phase.ON_SCENE:
                    self._log("scene_complete", amb.id, f"incident {inc.id} treated on scene", clock)
                    m.phase = Phase.WAITING
                    continue
                self._complete(m, amb, inc, clock)
                return

    def _arrive(self, m: Mission, amb: Ambulance, inc: Incident, clock: float) -> None:
        if m.phase == Phase.TO_INCIDENT:
            amb.status = AmbulanceStatus.AT_INCIDENT
            inc.status = IncidentStatus.ARRIVED
            m.phase = Phase.ON_SCENE
            m.timer_left = self.config.scene_service_min
            response = clock - inc.created_at * self.config.tick_minutes
            self.response_times_min[inc.id] = response
            self._log("ambulance_arrived", amb.id,
                      f"incident {inc.id}, response {response:.2f} min", clock)
        else:  # arrived at hospital
            m.phase = Phase.HANDOVER
            m.timer_left = self.config.handover_min
            self._discharges.append((clock + self.config.patient_stay_min, m.hospital_id))
            self._log("hospital_arrival", amb.id,
                      f"incident {inc.id} patient at hospital {m.hospital_id}", clock)

    def _start_transport(self, m: Mission, amb: Ambulance, inc: Incident, clock: float) -> bool:
        decision = select_hospital(
            self.city, amb.current_node_id, inc.required_capability, self.hospitals)
        self.hospital_decisions[inc.id] = decision
        if decision.hospital_id is None or decision.route is None:
            return False
        reserve_bed(decision, self.hospitals)  # atomic: selection and reservation, no gap
        m.hospital_id = decision.hospital_id
        m.phase = Phase.TO_HOSPITAL
        m.load_route(decision.route.steps)
        m.route_revision = self.city.routing_revision
        amb.status = AmbulanceStatus.TO_HOSPITAL
        inc.status = IncidentStatus.TRANSPORTING
        self._log("transport_started", amb.id, decision.explanation, clock)
        return True

    def _complete(self, m: Mission, amb: Ambulance, inc: Incident, clock: float) -> None:
        amb.status = AmbulanceStatus.AVAILABLE
        amb.assigned_incident_id = None
        inc.status = IncidentStatus.RESOLVED
        del self.missions[amb.id]
        self._log("incident_resolved", inc.id, f"ambulance {amb.id} available again", clock)

    @staticmethod
    def _at_route_node(m: Mission) -> bool:
        if m.step_index >= len(m.steps):
            return True
        return m.step_left >= m.steps[m.step_index].minutes - EPS

    def _recalculate_route(self, m: Mission, amb: Ambulance, inc: Incident) -> None:
        """Replan at a node boundary; an in-progress road is completed with its original cost."""
        destination = inc.node_id if m.phase == Phase.TO_INCIDENT else next(
            h.node_id for h in self.hospitals if h.id == m.hospital_id
        )
        result = astar(self.city, amb.current_node_id, destination)
        m.route_revision = self.city.routing_revision
        if result.found:
            m.load_route(result.steps)
            m.route_unreachable = False
            self._log("route_recalculated", amb.id,
                      f"incident {inc.id}: route from node {amb.current_node_id} to {destination}, "
                      f"{result.cost_min:.2f} min")
        else:
            m.steps = []
            m.step_index = 0
            m.step_left = 0.0
            m.route_unreachable = True
            self._log("route_unreachable", amb.id,
                      f"incident {inc.id}: no route from node {amb.current_node_id} to {destination}; "
                      "mission is waiting for road conditions to change")
