"""Thread-safe in-process registry around the existing deterministic engine."""
from __future__ import annotations

from dataclasses import dataclass
from threading import RLock
from uuid import uuid4

from app.api.errors import ApiError
from app.api.schemas import SimulationConfigIn
from app.api.serializers import serialize_incident, serialize_road, serialize_simulation
from app.models.entities import Capability
from app.simulation.engine import Simulation, SimulationConfig
from app.simulation.metrics import compute_metrics
from app.simulation.scenario import default_fleet, default_hospitals
from app.simulation.synthetic_city import build_grid_city

RunStatus = str


@dataclass
class SimulationSession:
    id: str
    config: SimulationConfigIn
    simulation: Simulation
    status: RunStatus = "IDLE"


class SimulationRegistry:
    def __init__(self) -> None:
        self._sessions: dict[str, SimulationSession] = {}
        self._lock = RLock()

    @staticmethod
    def _engine_config(config: SimulationConfigIn) -> SimulationConfig:
        return SimulationConfig(
            seed=config.seed,
            policy=config.policy,
            tick_minutes=config.tick_minutes,
            incident_probability=config.incident_probability,
            automatic_incident_generation=config.automatic_incident_generation,
            traffic_change_probability=config.traffic_change_probability,
            max_ticks=config.max_ticks,
        )

    def _new_simulation(self, config: SimulationConfigIn) -> Simulation:
        return Simulation(build_grid_city(), default_fleet(), default_hospitals(),
                          self._engine_config(config))

    def _find(self, simulation_id: str) -> SimulationSession:
        session = self._sessions.get(simulation_id)
        if session is None:
            raise ApiError("simulation_not_found", f"unknown simulation id '{simulation_id}'", 404)
        return session

    def create(self, config: SimulationConfigIn) -> dict:
        with self._lock:
            simulation_id = str(uuid4())
            session = SimulationSession(simulation_id, config, self._new_simulation(config))
            self._sessions[simulation_id] = session
            return serialize_simulation(session.simulation, session.id, session.status)

    def state(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            return serialize_simulation(session.simulation, session.id, session.status)

    def start(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            if session.status == "RUNNING":
                raise ApiError("simulation_already_running", "simulation is already running", 409)
            if session.status == "FINISHED":
                raise ApiError("simulation_finished", "finished simulation must be reset before it can start", 409)
            session.status = "RUNNING"
            return serialize_simulation(session.simulation, session.id, session.status)

    def pause(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            if session.status == "PAUSED":
                raise ApiError("simulation_already_paused", "simulation is already paused", 409)
            if session.status != "RUNNING":
                raise ApiError("simulation_not_running", "only a running simulation can be paused", 409)
            session.status = "PAUSED"
            return serialize_simulation(session.simulation, session.id, session.status)

    def step(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            if session.status == "FINISHED":
                raise ApiError("simulation_finished", "finished simulation must be reset before stepping", 409)
            was_running = session.status == "RUNNING"
            session.simulation.step()
            max_ticks = session.config.max_ticks
            if max_ticks is not None and session.simulation.tick >= max_ticks:
                session.status = "FINISHED"
            elif (was_running and not session.config.automatic_incident_generation
                  and not session.simulation.has_active_work):
                session.status = "IDLE"
            else:
                session.status = "RUNNING" if was_running else "PAUSED"
            return serialize_simulation(session.simulation, session.id, session.status)

    def reset(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            session.simulation = self._new_simulation(session.config)
            session.status = "IDLE"
            session.simulation._log("simulation_reset", None,
                                     f"Scenario {session.config.scenario_id}, "
                                     f"policy {session.config.policy}, seed {session.config.seed}")
            return serialize_simulation(session.simulation, session.id, session.status)

    def metrics(self, simulation_id: str) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            return compute_metrics(session.simulation).to_dict()

    def add_incident(self, simulation_id: str, node_id: int, severity, capability) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            try:
                incident = session.simulation.add_incident(
                    node_id, severity, Capability(capability),
                )
            except (ValueError, KeyError) as exc:
                raise ApiError("invalid_incident", str(exc), 422) from exc
            return serialize_incident(incident)

    def update_road(
        self, simulation_id: str, road_id: int,
        *, is_blocked: bool | None, traffic_factor: float | None,
    ) -> dict:
        with self._lock:
            session = self._find(simulation_id)
            try:
                road = session.simulation.update_road(
                    road_id, is_blocked=is_blocked, traffic_factor=traffic_factor,
                )
            except (ValueError, KeyError) as exc:
                raise ApiError("invalid_road", str(exc), 422) from exc
            return serialize_road(road)


simulation_registry = SimulationRegistry()
