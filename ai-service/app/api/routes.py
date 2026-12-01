"""HTTP endpoints of the AI service. Stateless: every request carries the data it needs,
and the service only recommends; the backend owns and updates simulation state."""
from __future__ import annotations

from fastapi import APIRouter

from app.algorithms.assignment import dispatch_optimal
from app.algorithms.astar import astar
from app.algorithms.dispatch import dispatch_baseline
from app.algorithms.hospital import select_hospital
from app.api.converters import build_city, decision_out, route_out, steps_out
from app.api.errors import ApiError
from app.api.schemas import (
    DispatchRequest, DispatchResponse, HealthResponse, HospitalCandidateOut,
    HospitalSelectRequest, HospitalSelectResponse, RoutePlanRequest, RoutePlanResponse,
)
from app.models.entities import Ambulance, Hospital, Incident

router = APIRouter()


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(status="ok", service="ai-service")


@router.post("/route/plan", response_model=RoutePlanResponse)
def plan_route(req: RoutePlanRequest) -> RoutePlanResponse:
    city = build_city(req.city)
    try:
        result = astar(city, req.from_node, req.to_node)
    except ValueError as exc:
        raise ApiError("unknown_node", str(exc)) from exc
    return RoutePlanResponse(
        found=result.found,
        path=result.path,
        steps=steps_out(result),
        total_time_min=result.cost_min if result.found else None,
        total_distance=result.distance_km if result.found else None,
        nodes_expanded=result.nodes_expanded,
        explanation=result.explanation,
    )


@router.post("/dispatch/assign", response_model=DispatchResponse)
def assign_dispatch(req: DispatchRequest) -> DispatchResponse:
    city = build_city(req.city)
    node_ids = {n.id for n in req.city.nodes}

    for label, ids in (("ambulance", [a.id for a in req.ambulances]),
                       ("incident", [i.id for i in req.incidents])):
        if len(ids) != len(set(ids)):
            raise ApiError("duplicate_id", f"duplicate {label} ids in request")
    for a in req.ambulances:
        if a.current_node_id not in node_ids:
            raise ApiError("unknown_node", f"ambulance {a.id} is at unknown node {a.current_node_id}")
    for i in req.incidents:
        if i.node_id not in node_ids:
            raise ApiError("unknown_node", f"incident {i.id} is at unknown node {i.node_id}")

    ambulances = [
        Ambulance(a.id, a.current_node_id, a.status, a.capability) for a in req.ambulances
    ]
    incidents = [
        Incident(i.id, i.node_id, i.severity, i.created_at, i.required_capability, i.status)
        for i in req.incidents
    ]
    policy = dispatch_baseline if req.policy == "baseline" else dispatch_optimal
    decisions = policy(city, incidents, ambulances, req.current_tick)
    return DispatchResponse(
        policy=req.policy,
        current_tick=req.current_tick,
        decisions=[decision_out(d) for d in decisions],
    )


@router.post("/hospital/select", response_model=HospitalSelectResponse)
def recommend_hospital(req: HospitalSelectRequest) -> HospitalSelectResponse:
    """Return a stateless recommendation; this endpoint never reserves a bed."""
    city = build_city(req.city)
    node_ids = {n.id for n in req.city.nodes}
    if req.from_node not in node_ids:
        raise ApiError("unknown_node", f"unknown source node {req.from_node}")
    ids = [h.id for h in req.hospitals]
    if len(ids) != len(set(ids)):
        raise ApiError("duplicate_id", "duplicate hospital ids in request")
    for hospital in req.hospitals:
        if hospital.node_id not in node_ids:
            raise ApiError("unknown_node", f"hospital {hospital.id} is at unknown node {hospital.node_id}")
    hospitals = [Hospital(
        h.id, h.node_id, h.name, h.total_capacity, h.occupied_capacity,
        frozenset(h.supported_categories),
    ) for h in req.hospitals]
    decision = select_hospital(city, req.from_node, req.required_capability, hospitals)
    route = decision.route
    return HospitalSelectResponse(
        hospital_id=decision.hospital_id,
        travel_time_min=decision.travel_time_min,
        route=route_out(route) if route is not None and route.found else None,
        candidates=[HospitalCandidateOut(
            hospital_id=c.hospital_id, travel_time_min=c.travel_time_min, note=c.note,
        ) for c in decision.candidates],
        explanation=decision.explanation + " No bed capacity was reserved.",
    )
