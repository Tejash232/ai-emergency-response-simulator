"""Request/response schemas for the AI service. Field names follow the team architecture doc.

Units: x, y and distance are in km; speed_limit is in km/h; times are in minutes.
All results are simulation estimates on synthetic data.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.models.entities import AmbulanceStatus, Capability, IncidentStatus, Severity

DISCLAIMER = "Simulation estimate on synthetic data. Not for real dispatch."

MAX_NODES = 2000
MAX_ROADS = 10000
MAX_AMBULANCES = 200
MAX_INCIDENTS = 200


def _capability(value):
    return value.lower() if isinstance(value, str) else value


def _severity(value):
    if isinstance(value, str):
        try:
            return Severity[value.upper()]
        except KeyError:
            raise ValueError("severity must be one of LOW, MEDIUM, HIGH, CRITICAL") from None
    return value


# ---- city -------------------------------------------------------------
class NodeIn(BaseModel):
    id: int
    x: float = Field(description="km")
    y: float = Field(description="km")
    label: str = ""


class RoadIn(BaseModel):
    id: int
    from_node: int
    to_node: int
    distance: float = Field(gt=0, description="road length in km")
    speed_limit: float = Field(gt=0, description="km/h")
    traffic_factor: float = Field(default=1.0, ge=1.0, description="1.0 = free flow")
    is_blocked: bool = False


class CityIn(BaseModel):
    nodes: list[NodeIn] = Field(min_length=1, max_length=MAX_NODES)
    roads: list[RoadIn] = Field(min_length=1, max_length=MAX_ROADS)


# ---- route output (shared) ----------------------------------------------
class StepOut(BaseModel):
    road_id: int
    from_node: int
    to_node: int
    distance: float = Field(description="km")
    time_min: float


class RouteOut(BaseModel):
    path: list[int]
    steps: list[StepOut]
    total_time_min: float
    total_distance: float = Field(description="km")


# ---- /route/plan -----------------------------------------------------------
class RoutePlanRequest(BaseModel):
    city: CityIn
    from_node: int
    to_node: int


class RoutePlanResponse(BaseModel):
    found: bool
    path: list[int]
    steps: list[StepOut]
    total_time_min: float | None
    total_distance: float | None = Field(description="km")
    nodes_expanded: int
    explanation: str
    disclaimer: str = DISCLAIMER


# ---- /dispatch/assign ---------------------------------------------------------
class AmbulanceIn(BaseModel):
    id: int
    current_node_id: int
    status: AmbulanceStatus = AmbulanceStatus.AVAILABLE
    capability: Capability = Capability.GENERAL

    _norm_capability = field_validator("capability", mode="before")(_capability)


class IncidentIn(BaseModel):
    id: int
    node_id: int
    severity: Severity
    created_at: int = Field(ge=0, description="simulation tick")
    status: IncidentStatus = IncidentStatus.PENDING
    required_capability: Capability = Capability.GENERAL

    _norm_severity = field_validator("severity", mode="before")(_severity)
    _norm_capability = field_validator("required_capability", mode="before")(_capability)


class DispatchRequest(BaseModel):
    city: CityIn
    policy: Literal["baseline", "optimal"] = "baseline"
    current_tick: int = Field(ge=0)
    ambulances: list[AmbulanceIn] = Field(max_length=MAX_AMBULANCES)
    incidents: list[IncidentIn] = Field(max_length=MAX_INCIDENTS)


class CandidateOut(BaseModel):
    ambulance_id: int
    response_time_min: float | None
    note: str


class DecisionOut(BaseModel):
    incident_id: int
    ambulance_id: int | None
    response_time_min: float | None
    route: RouteOut | None
    candidates: list[CandidateOut]
    explanation: str


class DispatchResponse(BaseModel):
    policy: str
    current_tick: int
    decisions: list[DecisionOut]
    disclaimer: str = DISCLAIMER


# ---- /hospital/select ---------------------------------------------------------
class HospitalIn(BaseModel):
    id: int
    node_id: int
    name: str
    total_capacity: int = Field(ge=0)
    occupied_capacity: int = Field(default=0, ge=0)
    supported_categories: list[Capability] = Field(default_factory=lambda: [Capability.GENERAL])

    _norm_capabilities = field_validator("supported_categories", mode="before")(
        lambda values: [_capability(value) for value in values]
    )

    @field_validator("occupied_capacity")
    @classmethod
    def occupied_does_not_exceed_total(cls, value, info):
        total = info.data.get("total_capacity")
        if total is not None and value > total:
            raise ValueError("occupied_capacity cannot exceed total_capacity")
        return value


class HospitalSelectRequest(BaseModel):
    city: CityIn
    from_node: int
    required_capability: Capability = Capability.GENERAL
    hospitals: list[HospitalIn] = Field(max_length=MAX_NODES)

    _norm_capability = field_validator("required_capability", mode="before")(_capability)


class HospitalCandidateOut(BaseModel):
    hospital_id: int
    travel_time_min: float | None
    note: str


class HospitalSelectResponse(BaseModel):
    hospital_id: int | None
    travel_time_min: float | None
    route: RouteOut | None
    candidates: list[HospitalCandidateOut]
    explanation: str
    disclaimer: str = DISCLAIMER


# ---- /health ---------------------------------------------------------------------
class HealthResponse(BaseModel):
    status: str
    service: str
    disclaimer: str = DISCLAIMER
