"""Stateful lifecycle endpoints wrapping the existing Python simulation engine."""
from __future__ import annotations

from fastapi import APIRouter

from app.api.schemas import (
    CreateIncidentRequest, EvaluationRequest, EvaluationResponse, IncidentStateOut,
    RoadStateOut, RoadUpdateRequest, SimulationCreateRequest,
    SimulationMetricsOut, SimulationStateOut,
)
from app.simulation.evaluate import compare_policies
from app.simulation.manager import simulation_registry

simulation_router = APIRouter(tags=["simulation lifecycle"])


@simulation_router.post("/simulations", response_model=SimulationStateOut)
def create_simulation(request: SimulationCreateRequest) -> dict:
    return simulation_registry.create(request.config)


@simulation_router.post("/simulations/{simulation_id}/start", response_model=SimulationStateOut)
def start_simulation(simulation_id: str) -> dict:
    return simulation_registry.start(simulation_id)


@simulation_router.post("/simulations/{simulation_id}/pause", response_model=SimulationStateOut)
def pause_simulation(simulation_id: str) -> dict:
    return simulation_registry.pause(simulation_id)


@simulation_router.post("/simulations/{simulation_id}/step", response_model=SimulationStateOut)
def step_simulation(simulation_id: str) -> dict:
    return simulation_registry.step(simulation_id)


@simulation_router.post("/simulations/{simulation_id}/reset", response_model=SimulationStateOut)
def reset_simulation(simulation_id: str) -> dict:
    return simulation_registry.reset(simulation_id)


@simulation_router.get("/simulations/{simulation_id}/state", response_model=SimulationStateOut)
def get_simulation_state(simulation_id: str) -> dict:
    return simulation_registry.state(simulation_id)


@simulation_router.get("/simulations/{simulation_id}/metrics", response_model=SimulationMetricsOut)
def get_simulation_metrics(simulation_id: str) -> dict:
    return simulation_registry.metrics(simulation_id)


@simulation_router.post("/simulations/{simulation_id}/incidents", response_model=IncidentStateOut)
def create_simulation_incident(simulation_id: str, request: CreateIncidentRequest) -> dict:
    return simulation_registry.add_incident(
        simulation_id, request.node_id, request.severity, request.required_capability,
    )


@simulation_router.patch("/simulations/{simulation_id}/roads/{road_id}", response_model=RoadStateOut)
def update_simulation_road(
    simulation_id: str, road_id: int, request: RoadUpdateRequest,
) -> dict:
    return simulation_registry.update_road(
        simulation_id, road_id,
        is_blocked=request.is_blocked,
        traffic_factor=request.traffic_factor,
    )


@simulation_router.post("/evaluations", response_model=EvaluationResponse)
def run_evaluation(request: EvaluationRequest) -> dict:
    report = compare_policies(
        policies=request.policies,
        seeds=request.seeds,
        ticks=request.ticks,
    )
    return {
        "request": request.model_dump(),
        "runs": [run.metrics.to_dict() for run in report.runs],
    }
