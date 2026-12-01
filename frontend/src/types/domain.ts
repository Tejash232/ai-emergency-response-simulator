/**
 * Domain types shared across the dashboard.
 *
 * Field names follow the team architecture doc and the ai-service schemas
 * (ai-service/app/api/schemas.py) so backend JSON maps 1:1.
 * Units: x, y and distance are km; speed_limit is km/h; times are simulated minutes.
 * All data is synthetic and every number is a simulation estimate.
 */

export const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CAPABILITIES = ['general', 'trauma', 'cardiac', 'pediatric'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export const INCIDENT_STATUSES = [
  'PENDING',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'TRANSPORTING',
  'RESOLVED',
  'UNASSIGNED',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const AMBULANCE_STATUSES = [
  'AVAILABLE',
  'TO_INCIDENT',
  'AT_INCIDENT',
  'TO_HOSPITAL',
  'UNAVAILABLE',
] as const;
export type AmbulanceStatus = (typeof AMBULANCE_STATUSES)[number];

export const POLICIES = ['baseline', 'optimal', 'nearest', 'random'] as const;
export type Policy = (typeof POLICIES)[number];

export type RunStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'FINISHED';

export interface CityNode {
  id: number;
  x: number;
  y: number;
  label: string;
}

export interface Road {
  id: number;
  from_node: number;
  to_node: number;
  distance: number;
  speed_limit: number;
  /** 1.0 = free flow, 2.0 = twice as slow. */
  traffic_factor: number;
  is_blocked: boolean;
}

export interface City {
  nodes: CityNode[];
  roads: Road[];
}

export interface Incident {
  id: number;
  node_id: number;
  severity: Severity;
  /** Simulation tick at which the incident was created. */
  created_at: number;
  status: IncidentStatus;
  assigned_ambulance_id: number | null;
  required_capability: Capability;
  /** Simulated minutes from creation to first ambulance arrival, once served. */
  response_time_min?: number | null;
}

export interface Point {
  x: number;
  y: number;
}

export interface Ambulance {
  id: number;
  current_node_id: number;
  status: AmbulanceStatus;
  capability: Capability;
  assigned_incident_id: number | null;
  /** Interpolated position (km) while moving between nodes; falls back to current node. */
  position?: Point | null;
  /** Remaining node path of the current mission, if any. */
  route?: number[];
  destination_node_id?: number | null;
  destination_hospital_id?: number | null;
}

export interface Hospital {
  id: number;
  node_id: number;
  name: string;
  total_capacity: number;
  occupied_capacity: number;
  supported_categories: Capability[];
}

export interface RouteStep {
  road_id: number;
  from_node: number;
  to_node: number;
  distance: number;
  time_min: number;
}

export interface RouteResult {
  path: number[];
  steps: RouteStep[];
  total_time_min: number;
  total_distance: number;
}

export interface Candidate {
  ambulance_id: number;
  response_time_min: number | null;
  note: string;
}

export interface HospitalCandidate {
  hospital_id: number;
  travel_time_min: number | null;
  available_capacity: number;
  note: string;
}

/** One dispatch decision as returned by POST /dispatch/assign, enriched by the backend. */
export interface DispatchDecision {
  incident_id: number;
  ambulance_id: number | null;
  response_time_min: number | null;
  route: RouteResult | null;
  candidates: Candidate[];
  explanation: string;
  /** Tick at which the decision was made (added by the backend). */
  tick: number;
  policy: Policy;
  hospital?: {
    hospital_id: number | null;
    candidates: HospitalCandidate[];
    explanation: string;
  } | null;
}

export interface SimEvent {
  id: string;
  tick: number;
  time_min: number;
  event_type: string;
  entity_id: number | null;
  detail: string;
}

export interface SimulationConfig {
  scenario_id: string;
  policy: Policy;
  seed: number;
  tick_minutes: number;
  incident_probability: number;
  automatic_incident_generation: boolean;
  traffic_change_probability: number;
  /** Optional episode length in ticks; the run finishes when reached. */
  max_ticks?: number | null;
}

export interface SimulationState {
  id: string;
  status: RunStatus;
  tick: number;
  time_min: number;
  config: SimulationConfig;
  city: City;
  incidents: Incident[];
  ambulances: Ambulance[];
  hospitals: Hospital[];
  /** Most recent dispatch decisions, newest first. */
  decisions: DispatchDecision[];
  /** Most recent events, newest first. */
  events: SimEvent[];
}

/** Mirrors SimulationMetrics in ai-service/app/simulation/metrics.py. */
export interface SimulationMetrics {
  policy: Policy;
  seed: number;
  simulated_minutes: number;
  incidents_total: number;
  served: number;
  resolved: number;
  unserved: number;
  expired: number;
  still_pending: number;
  mean_response_min: number | null;
  median_response_min: number | null;
  p95_response_min: number | null;
  max_response_min: number | null;
  mean_response_by_severity: Partial<Record<Severity, number>>;
  total_distance_km: number;
  distance_by_ambulance_km: Record<string, number>;
  mean_utilization: number;
  utilization_by_ambulance: Record<string, number>;
  hospital_delayed_missions: number;
  hospital_wait_min_total: number;
  hospital_occupancy_ratio: number | null;
}

export interface EvaluationRequest {
  policies: Policy[];
  seeds: number[];
  ticks: number;
}

export interface EvaluationResult {
  request: EvaluationRequest;
  runs: SimulationMetrics[];
}

export interface CreateIncidentInput {
  node_id: number;
  severity: Severity;
  required_capability: Capability;
}

export interface RoadUpdateInput {
  is_blocked?: boolean;
  traffic_factor?: number;
}

export const DISCLAIMER =
  'SIMULATION ESTIMATE — NOT FOR REAL DISPATCH. All data is synthetic and educational.';
