"""Explicit serializers for the frontend simulation contracts."""
from __future__ import annotations

from app.algorithms.astar import PathResult
from app.algorithms.dispatch import DispatchDecision
from app.algorithms.hospital import HospitalDecision
from app.models.entities import Ambulance, Hospital, Incident, Road
from app.simulation.engine import Mission, Simulation


def _route(route: PathResult | None) -> dict | None:
    if route is None or not route.found:
        return None
    return {
        "path": route.path,
        "steps": [{
            "road_id": step.road_id,
            "from_node": step.from_node,
            "to_node": step.to_node,
            "distance": step.distance_km,
            "time_min": step.minutes,
        } for step in route.steps],
        "total_time_min": route.cost_min,
        "total_distance": route.distance_km,
    }


def serialize_road(road: Road) -> dict:
    return {
        "id": road.id,
        "from_node": road.from_node,
        "to_node": road.to_node,
        "distance": road.distance_km,
        "speed_limit": road.speed_limit_kmh,
        "traffic_factor": road.traffic_factor,
        "is_blocked": road.is_blocked,
    }


def serialize_incident(incident: Incident, response_time: float | None = None) -> dict:
    return {
        "id": incident.id,
        "node_id": incident.node_id,
        "severity": incident.severity.name,
        "created_at": incident.created_at,
        "status": incident.status.value,
        "assigned_ambulance_id": incident.assigned_ambulance_id,
        "required_capability": incident.required_capability.value,
        "response_time_min": response_time,
    }


def _hospital_decision(decision: HospitalDecision | None, hospitals: list[Hospital]) -> dict | None:
    if decision is None:
        return None
    available_by_id = {h.id: h.available_capacity for h in hospitals}
    return {
        "hospital_id": decision.hospital_id,
        "candidates": [{
            "hospital_id": c.hospital_id,
            "travel_time_min": c.travel_time_min,
            "available_capacity": available_by_id.get(c.hospital_id, 0),
            "note": c.note,
        } for c in decision.candidates],
        "explanation": decision.explanation,
    }


def _decision(
    tick: int, policy: str, decision: DispatchDecision,
    hospital_decision: HospitalDecision | None, hospitals: list[Hospital],
) -> dict:
    return {
        "incident_id": decision.incident_id,
        "ambulance_id": decision.ambulance_id,
        "response_time_min": decision.response_time_min,
        "route": _route(decision.route),
        "candidates": [{
            "ambulance_id": c.ambulance_id,
            "response_time_min": c.response_time_min,
            "note": c.note,
        } for c in decision.candidates],
        "explanation": decision.explanation,
        "tick": tick,
        "policy": policy,
        "hospital": _hospital_decision(hospital_decision, hospitals),
    }


def _ambulance(sim: Simulation, ambulance: Ambulance) -> dict:
    mission: Mission | None = sim.missions.get(ambulance.id)
    route: list[int] = []
    destination_node_id = None
    destination_hospital_id = None
    position = None
    if mission is not None:
        if mission.phase.value == "TO_INCIDENT":
            destination_node_id = sim._inc[mission.incident_id].node_id
        elif mission.hospital_id is not None:
            destination_hospital_id = mission.hospital_id
            destination_node_id = next(h.node_id for h in sim.hospitals if h.id == mission.hospital_id)
        route = [ambulance.current_node_id] + [
            step.to_node for step in mission.steps[mission.step_index:]
        ]
        if (mission.phase.value in ("TO_INCIDENT", "TO_HOSPITAL")
                and mission.step_index < len(mission.steps)):
            step = mission.steps[mission.step_index]
            start, end = sim.city.node(step.from_node), sim.city.node(step.to_node)
            fraction = (1.0 - mission.step_left / step.minutes) if step.minutes else 1.0
            fraction = max(0.0, min(1.0, fraction))
            position = {
                "x": start.x + (end.x - start.x) * fraction,
                "y": start.y + (end.y - start.y) * fraction,
            }
    return {
        "id": ambulance.id,
        "current_node_id": ambulance.current_node_id,
        "status": ambulance.status.value,
        "capability": ambulance.capability.value,
        "assigned_incident_id": ambulance.assigned_incident_id,
        "position": position,
        "route": route,
        "destination_node_id": destination_node_id,
        "destination_hospital_id": destination_hospital_id,
    }


def serialize_simulation(sim: Simulation, simulation_id: str, status: str) -> dict:
    decisions = [
        _decision(tick, policy, decision,
                  sim.hospital_decisions.get(decision.incident_id), sim.hospitals)
        for tick, policy, decision in reversed(sim.dispatch_decisions)
    ]
    events = [{
        "id": f"{simulation_id}-{index + 1}",
        "tick": event.tick,
        "time_min": event.time_min,
        "event_type": event.event_type,
        "entity_id": event.entity_id,
        "detail": event.detail,
    } for index, event in reversed(list(enumerate(sim.events)))]
    return {
        "id": simulation_id,
        "status": status,
        "tick": sim.tick,
        "time_min": sim.time_min,
        "config": {
            "scenario_id": "grid-5x5",
            "policy": sim.config.policy,
            "seed": sim.config.seed,
            "tick_minutes": sim.config.tick_minutes,
            "incident_probability": sim.config.incident_probability,
            "automatic_incident_generation": sim.config.automatic_incident_generation,
            "traffic_change_probability": sim.config.traffic_change_probability,
            "max_ticks": getattr(sim.config, "max_ticks", None),
        },
        "city": {
            "nodes": [{"id": n.id, "x": n.x, "y": n.y, "label": n.label}
                      for n in sim.city.nodes],
            "roads": [serialize_road(road) for road in sim.city.roads],
        },
        "incidents": [serialize_incident(i, sim.response_times_min.get(i.id))
                      for i in sim.incidents],
        "ambulances": [_ambulance(sim, a) for a in sim.ambulances],
        "hospitals": [{
            "id": h.id,
            "node_id": h.node_id,
            "name": h.name,
            "total_capacity": h.total_capacity,
            "occupied_capacity": h.occupied_capacity,
            "supported_categories": sorted(c.value for c in h.supported_categories),
        } for h in sim.hospitals],
        "decisions": decisions,
        "events": events,
    }
