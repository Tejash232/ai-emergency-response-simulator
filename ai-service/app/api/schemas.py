"""Request/response schemas for the AI service. Field names follow the team architecture doc.

Units: x, y and distance are in km; speed_limit is in km/h; times are in minutes.
All results are simulation estimates on synthetic data.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.entities import AmbulanceStatus, Capability, IncidentStatus, Severity

DISCLAIMER = "SIMULATION ESTIMATE — NOT FOR REAL DISPATCH. Simulation estimate on synthetic data."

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


# ---- stateful simulation API -----------------------------------------------
class SimulationConfigIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario_id: Literal["grid-5x5"] = "grid-5x5"
    policy: Literal["baseline", "optimal", "nearest", "random"] = "baseline"
    seed: int = Field(default=42, ge=0)
    tick_minutes: float = Field(default=1.0, gt=0)
    incident_probability: float = Field(default=0.25, ge=0, le=1)
    automatic_incident_generation: bool = False
    traffic_change_probability: float = Field(default=0.3, ge=0, le=1)
    max_ticks: int | None = Field(default=240, ge=1)


class SimulationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    config: SimulationConfigIn = Field(default_factory=SimulationConfigIn)


class SimulationConfigOut(SimulationConfigIn):
    pass


class PositionOut(BaseModel):
    x: float
    y: float


class CityNodeOut(NodeIn):
    pass


class RoadStateOut(BaseModel):
    id: int
    from_node: int
    to_node: int
    distance: float
    speed_limit: float
    traffic_factor: float
    is_blocked: bool


class CityStateOut(BaseModel):
    nodes: list[CityNodeOut]
    roads: list[RoadStateOut]


class IncidentStateOut(BaseModel):
    id: int
    node_id: int
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    created_at: int
    status: IncidentStatus
    assigned_ambulance_id: int | None
    required_capability: Capability
    response_time_min: float | None = None


class AmbulanceStateOut(BaseModel):
    id: int
    current_node_id: int
    status: AmbulanceStatus
    capability: Capability
    assigned_incident_id: int | None
    position: PositionOut | None
    route: list[int]
    destination_node_id: int | None
    destination_hospital_id: int | None


class HospitalStateOut(BaseModel):
    id: int
    node_id: int
    name: str
    total_capacity: int
    occupied_capacity: int
    supported_categories: list[Capability]


class HospitalCandidateStateOut(HospitalCandidateOut):
    available_capacity: int


class HospitalDecisionStateOut(BaseModel):
    hospital_id: int | None
    candidates: list[HospitalCandidateStateOut]
    explanation: str


class DispatchDecisionStateOut(DecisionOut):
    tick: int
    policy: Literal["baseline", "optimal", "nearest", "random"]
    hospital: HospitalDecisionStateOut | None = None


class SimEventOut(BaseModel):
    id: str
    tick: int
    time_min: float
    event_type: str
    entity_id: int | None
    detail: str


class SimulationStateOut(BaseModel):
    id: str
    status: Literal["IDLE", "RUNNING", "PAUSED", "FINISHED"]
    tick: int
    time_min: float
    config: SimulationConfigOut
    city: CityStateOut
    incidents: list[IncidentStateOut]
    ambulances: list[AmbulanceStateOut]
    hospitals: list[HospitalStateOut]
    decisions: list[DispatchDecisionStateOut]
    events: list[SimEventOut]


class SimulationMetricsOut(BaseModel):
    policy: Literal["baseline", "optimal", "nearest", "random"]
    seed: int
    simulated_minutes: float
    incidents_total: int
    served: int
    resolved: int
    unserved: int
    expired: int
    still_pending: int
    mean_response_min: float | None
    median_response_min: float | None
    p95_response_min: float | None
    max_response_min: float | None
    mean_response_by_severity: dict[str, float]
    total_distance_km: float
    distance_by_ambulance_km: dict[int, float]
    mean_utilization: float
    utilization_by_ambulance: dict[int, float]
    hospital_delayed_missions: int
    hospital_wait_min_total: float
    hospital_occupancy_ratio: float | None
    disclaimer: str = DISCLAIMER


class CreateIncidentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_id: int = Field(ge=0)
    severity: Severity
    required_capability: Capability = Capability.GENERAL

    _norm_severity = field_validator("severity", mode="before")(_severity)
    _norm_capability = field_validator("required_capability", mode="before")(_capability)


class RoadUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_blocked: bool | None = None
    traffic_factor: float | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def at_least_one_change(self):
        if self.is_blocked is None and self.traffic_factor is None:
            raise ValueError("provide is_blocked and/or traffic_factor")
        return self


class EvaluationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    policies: list[Literal["baseline", "optimal", "nearest", "random"]] = Field(min_length=1, max_length=4)
    seeds: list[int] = Field(min_length=1, max_length=50)
    ticks: int = Field(ge=1, le=2000)

    @field_validator("seeds")
    @classmethod
    def seeds_non_negative(cls, value):
        if any(seed < 0 for seed in value):
            raise ValueError("seeds must be non-negative")
        return value

    @model_validator(mode="after")
    def unique_values_and_reasonable_work(self):
        if len(set(self.policies)) != len(self.policies):
            raise ValueError("policies must be unique")
        if len(set(self.seeds)) != len(self.seeds):
            raise ValueError("seeds must be unique")
        if len(self.policies) * len(self.seeds) > 200:
            raise ValueError("at most 200 policy/seed runs are allowed per evaluation")
        return self


class EvaluationResponse(BaseModel):
    request: EvaluationRequest
    runs: list[SimulationMetricsOut]
