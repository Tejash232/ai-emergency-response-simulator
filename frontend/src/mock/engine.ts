/**
 * In-browser DEMO simulation engine.
 *
 * It exists so the dashboard can be built, tested and demoed before the Express backend
 * lands. It follows the same tick order as ai-service/app/simulation/engine.py:
 * release discharges -> generate incident -> change traffic -> expire stale incidents
 * -> dispatch -> expire stale incidents -> track busy time -> advance missions.
 *
 * It is NOT the authoritative engine. With VITE_DATA_SOURCE=api the browser only displays
 * what the backend sends.
 */
import { astar, buildGraph, type Graph } from '../lib/routing';
import type {
  Ambulance,
  Capability,
  CreateIncidentInput,
  DispatchDecision,
  Hospital,
  HospitalCandidate,
  Incident,
  Road,
  RoadUpdateInput,
  RouteStep,
  Severity,
  SimEvent,
  SimulationConfig,
  SimulationMetrics,
  SimulationState,
} from '../types/domain';
import { SEVERITIES } from '../types/domain';
import { buildGridCity, defaultFleet, defaultHospitals } from './city';
import { dispatch } from './dispatch';
import { Rng } from './rng';

const EPS = 1e-9;
const MAX_EVENTS = 300;
const MAX_DECISIONS = 100;
const TRAFFIC_FACTORS = [1, 1.5, 2, 3];

export const DEFAULT_CONFIG: SimulationConfig = {
  scenario_id: 'grid-5x5',
  policy: 'baseline',
  seed: 42,
  tick_minutes: 1,
  incident_probability: 0.25,
  automatic_incident_generation: false,
  traffic_change_probability: 0.3,
  max_ticks: 240,
};

const SCENE_SERVICE_MIN = 8;
const HANDOVER_MIN = 5;
const PATIENT_STAY_MIN = 60;
const INCIDENT_TIMEOUT_TICKS = 30;

type Phase = 'TO_INCIDENT' | 'ON_SCENE' | 'WAITING_FOR_HOSPITAL' | 'TO_HOSPITAL' | 'HANDOVER';

interface Mission {
  ambulanceId: number;
  incidentId: number;
  phase: Phase;
  steps: RouteStep[];
  stepIndex: number;
  stepLeft: number;
  timerLeft: number;
  hospitalId: number | null;
}

export class DemoSimulation {
  readonly id: string;
  config: SimulationConfig;
  status: SimulationState['status'] = 'IDLE';
  tick = 0;
  city = buildGridCity();
  ambulances: Ambulance[] = defaultFleet();
  hospitals: Hospital[] = defaultHospitals();
  incidents: Incident[] = [];
  decisions: DispatchDecision[] = [];
  events: SimEvent[] = [];

  private graph: Graph = buildGraph(this.city);
  private missions = new Map<number, Mission>();
  private discharges: { at: number; hospitalId: number }[] = [];
  private responseTimes = new Map<number, number>();
  private busyMin = new Map<number, number>();
  private distanceKm = new Map<number, number>();
  private nextIncidentId = 1;
  private eventSeq = 0;
  private incidentRng!: Rng;
  private trafficRng!: Rng;
  private policyRng!: Rng;

  constructor(id: string, config: Partial<SimulationConfig> = {}) {
    this.id = id;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.reset();
  }

  get timeMin(): number {
    return this.tick * this.config.tick_minutes;
  }

  reset(): void {
    this.status = 'IDLE';
    this.tick = 0;
    this.city = buildGridCity();
    this.graph = buildGraph(this.city);
    this.ambulances = defaultFleet();
    this.hospitals = defaultHospitals();
    this.incidents = [];
    this.decisions = [];
    this.events = [];
    this.missions.clear();
    this.discharges = [];
    this.responseTimes.clear();
    this.busyMin = new Map(this.ambulances.map((a) => [a.id, 0]));
    this.distanceKm = new Map(this.ambulances.map((a) => [a.id, 0]));
    this.nextIncidentId = 1;
    this.eventSeq = 0;
    // Separate streams, so every policy sees the same incidents and traffic per seed.
    this.incidentRng = new Rng(this.config.seed);
    this.trafficRng = new Rng(this.config.seed + 1);
    this.policyRng = new Rng(this.config.seed + 2);
    this.log('simulation_reset', null, `Scenario ${this.config.scenario_id}, policy ${this.config.policy}, seed ${this.config.seed}`);
  }

  // ---- commands -------------------------------------------------------------
  addIncident(input: CreateIncidentInput): Incident {
    if (!this.graph.pos.has(input.node_id)) throw new Error(`Unknown node id ${input.node_id}`);
    const inc: Incident = {
      id: this.nextIncidentId++,
      node_id: input.node_id,
      severity: input.severity,
      created_at: this.tick,
      status: 'PENDING',
      assigned_ambulance_id: null,
      required_capability: input.required_capability,
      response_time_min: null,
    };
    this.incidents.push(inc);
    this.log('incident_created', inc.id, `${inc.severity} ${inc.required_capability} incident at node ${inc.node_id}`);
    return inc;
  }

  updateRoad(roadId: number, input: RoadUpdateInput): Road {
    const road = this.city.roads.find((r) => r.id === roadId);
    if (!road) throw new Error(`Unknown road id ${roadId}`);
    if (input.traffic_factor !== undefined) {
      if (!(input.traffic_factor >= 1)) throw new Error('traffic_factor must be >= 1');
      road.traffic_factor = input.traffic_factor;
    }
    if (input.is_blocked !== undefined) road.is_blocked = input.is_blocked;
    this.log('road_updated', road.id, `road ${road.id} ${road.is_blocked ? 'blocked' : 'open'}, traffic x${road.traffic_factor}`);
    return road;
  }

  step(): void {
    if (this.status === 'FINISHED') return;
    const wasRunning = this.status === 'RUNNING';
    this.tick += 1;
    this.releaseDischarges();
    this.maybeGenerateIncident();
    if (this.hasActiveWork()) this.maybeChangeTraffic();
    this.runDispatch();
    this.expireIncidents();
    for (const a of this.ambulances) {
      if (a.status !== 'AVAILABLE') this.busyMin.set(a.id, (this.busyMin.get(a.id) ?? 0) + this.config.tick_minutes);
    }
    for (const id of [...this.missions.keys()].sort((a, b) => a - b)) {
      this.advanceMission(this.missions.get(id)!, this.config.tick_minutes);
    }
    if (this.config.max_ticks && this.tick >= this.config.max_ticks) {
      this.status = 'FINISHED';
      this.log('simulation_finished', null, `Reached ${this.config.max_ticks} ticks`);
    } else if (wasRunning && !this.config.automatic_incident_generation && !this.hasActiveWork()) {
      this.status = 'IDLE';
      this.log('simulation_idle', null, 'No pending incidents or active ambulance missions');
    }
  }

  private hasActiveWork(): boolean {
    const activeStatuses = new Set(['PENDING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'TRANSPORTING']);
    return this.missions.size > 0 || this.incidents.some((incident) => activeStatuses.has(incident.status));
  }

  // ---- snapshot & metrics ------------------------------------------------------
  snapshot(): SimulationState {
    return structuredClone({
      id: this.id,
      status: this.status,
      tick: this.tick,
      time_min: this.timeMin,
      config: this.config,
      city: this.city,
      incidents: this.incidents,
      ambulances: this.ambulances,
      hospitals: this.hospitals,
      decisions: this.decisions,
      events: this.events,
    });
  }

  metrics(): SimulationMetrics {
    const elapsed = this.timeMin;
    const times = [...this.responseTimes.values()];
    const bySev: Partial<Record<Severity, number[]>> = {};
    for (const inc of this.incidents) {
      const t = this.responseTimes.get(inc.id);
      if (t !== undefined) (bySev[inc.severity] ??= []).push(t);
    }
    const util: Record<string, number> = {};
    for (const [id, busy] of this.busyMin) util[id] = elapsed > EPS ? Math.min(1, busy / elapsed) : 0;
    const expired = this.incidents.filter((i) => i.status === 'UNASSIGNED').length;
    const pending = this.incidents.filter((i) => i.status === 'PENDING').length;
    const totalBeds = this.hospitals.reduce((a, h) => a + h.total_capacity, 0);
    const usedBeds = this.hospitals.reduce((a, h) => a + h.occupied_capacity, 0);
    const waiting = [...this.missions.values()].filter((m) => m.phase === 'WAITING_FOR_HOSPITAL').length;
    const meanBySev: Partial<Record<Severity, number>> = {};
    for (const s of SEVERITIES) if (bySev[s]?.length) meanBySev[s] = mean(bySev[s]!);
    return {
      policy: this.config.policy,
      seed: this.config.seed,
      simulated_minutes: elapsed,
      incidents_total: this.incidents.length,
      served: times.length,
      resolved: this.incidents.filter((i) => i.status === 'RESOLVED').length,
      unserved: expired + pending,
      expired,
      still_pending: pending,
      mean_response_min: times.length ? mean(times) : null,
      median_response_min: percentile(times, 50),
      p95_response_min: percentile(times, 95),
      max_response_min: times.length ? Math.max(...times) : null,
      mean_response_by_severity: meanBySev,
      total_distance_km: [...this.distanceKm.values()].reduce((a, b) => a + b, 0),
      distance_by_ambulance_km: Object.fromEntries(this.distanceKm),
      mean_utilization: Object.values(util).length ? mean(Object.values(util)) : 0,
      utilization_by_ambulance: util,
      hospital_delayed_missions: waiting,
      hospital_wait_min_total: 0,
      hospital_occupancy_ratio: totalBeds ? usedBeds / totalBeds : null,
    };
  }

  // ---- tick phases ----------------------------------------------------------------
  private releaseDischarges() {
    const due = this.discharges.filter((d) => d.at <= this.timeMin + EPS);
    this.discharges = this.discharges.filter((d) => d.at > this.timeMin + EPS);
    for (const d of due) {
      const h = this.hospital(d.hospitalId);
      h.occupied_capacity = Math.max(0, h.occupied_capacity - 1);
      this.log('bed_released', h.id, `${h.name}: bed released (${h.occupied_capacity}/${h.total_capacity})`);
    }
  }

  private maybeGenerateIncident() {
    if (!this.config.automatic_incident_generation) return;
    if (this.incidentRng.next() >= this.config.incident_probability) return;
    const node = this.incidentRng.choice(this.city.nodes).id;
    const severity = this.incidentRng.weighted(SEVERITIES, [4, 3, 2, 1]);
    const capability = this.incidentRng.weighted<Capability>(['general', 'trauma'], [8, 2]);
    this.addIncident({ node_id: node, severity, required_capability: capability });
  }

  private maybeChangeTraffic() {
    if (this.trafficRng.next() >= this.config.traffic_change_probability) return;
    const road = this.city.roads[this.trafficRng.int(this.city.roads.length)];
    road.traffic_factor = this.trafficRng.choice(TRAFFIC_FACTORS);
    this.log('traffic_changed', road.id, `road ${road.id} traffic factor ${road.traffic_factor}`);
  }

  private expireIncidents() {
    for (const inc of this.incidents) {
      if (inc.status === 'PENDING' && this.tick - inc.created_at > INCIDENT_TIMEOUT_TICKS
        && this.ambulances.some((ambulance) => ambulance.status === 'AVAILABLE')) {
        inc.status = 'UNASSIGNED';
        this.log('incident_expired', inc.id, `incident ${inc.id} waited over ${INCIDENT_TIMEOUT_TICKS} ticks`);
      }
    }
  }

  private runDispatch() {
    const pending = this.incidents.filter((i) => i.status === 'PENDING');
    if (!pending.length) return;
    const decisions = dispatch(this.config.policy, this.graph, pending, this.ambulances, this.tick, this.policyRng);
    for (const d of decisions) {
      if (d.ambulance_id === null || !d.route) continue;
      const amb = this.ambulance(d.ambulance_id);
      const inc = this.incident(d.incident_id);
      amb.status = 'TO_INCIDENT';
      amb.assigned_incident_id = inc.id;
      amb.destination_node_id = inc.node_id;
      inc.status = 'EN_ROUTE';
      inc.assigned_ambulance_id = amb.id;
      const m: Mission = {
        ambulanceId: amb.id,
        incidentId: inc.id,
        phase: 'TO_INCIDENT',
        steps: [],
        stepIndex: 0,
        stepLeft: 0,
        timerLeft: 0,
        hospitalId: null,
      };
      this.loadRoute(m, d.route.steps);
      this.missions.set(amb.id, m);
      this.decisions.unshift(d);
      this.log('dispatched', amb.id, `ambulance ${amb.id} -> incident ${inc.id} (${d.route.total_time_min.toFixed(1)} min est.)`);
    }
    this.decisions.length = Math.min(this.decisions.length, MAX_DECISIONS);
  }

  private advanceMission(m: Mission, budget: number) {
    const amb = this.ambulance(m.ambulanceId);
    const inc = this.incident(m.incidentId);
    let left = budget;
    let guard = 0;
    while (left > EPS && guard++ < 100) {
      if (m.phase === 'TO_INCIDENT' || m.phase === 'TO_HOSPITAL') {
        if (m.stepIndex >= m.steps.length) {
          this.arrive(m, amb, inc, budget - left);
          continue;
        }
        const step = m.steps[m.stepIndex];
        const used = Math.min(left, m.stepLeft);
        m.stepLeft -= used;
        left -= used;
        this.distanceKm.set(amb.id, (this.distanceKm.get(amb.id) ?? 0) + (step.distance * used) / Math.max(step.time_min, EPS));
        if (m.stepLeft <= EPS) {
          amb.current_node_id = step.to_node;
          m.stepIndex += 1;
          m.stepLeft = m.steps[m.stepIndex]?.time_min ?? 0;
        }
        this.updatePosition(m, amb);
      } else if (m.phase === 'ON_SCENE' || m.phase === 'HANDOVER') {
        const used = Math.min(left, m.timerLeft);
        m.timerLeft -= used;
        left -= used;
        if (m.timerLeft <= EPS) {
          if (m.phase === 'ON_SCENE') this.startTransport(m, amb, inc);
          else this.finish(m, amb, inc);
          if (!this.missions.has(amb.id)) return;
        }
      } else {
        // WAITING_FOR_HOSPITAL: retry once per tick.
        this.startTransport(m, amb, inc);
        return;
      }
    }
    // Arrival exactly at the end of the budget.
    if ((m.phase === 'TO_INCIDENT' || m.phase === 'TO_HOSPITAL') && m.stepIndex >= m.steps.length) {
      this.arrive(m, amb, inc, budget);
    }
  }

  private arrive(m: Mission, amb: Ambulance, inc: Incident, usedInTick: number) {
    amb.position = null;
    amb.route = [];
    if (m.phase === 'TO_INCIDENT') {
      const at = this.timeMin - this.config.tick_minutes + usedInTick;
      const response = Math.max(0, at - inc.created_at * this.config.tick_minutes);
      this.responseTimes.set(inc.id, response);
      inc.response_time_min = response;
      inc.status = 'ARRIVED';
      amb.status = 'AT_INCIDENT';
      m.phase = 'ON_SCENE';
      m.timerLeft = SCENE_SERVICE_MIN;
      this.log('arrived_at_incident', amb.id, `ambulance ${amb.id} reached incident ${inc.id} after ${response.toFixed(1)} min`);
    } else {
      m.phase = 'HANDOVER';
      m.timerLeft = HANDOVER_MIN;
      amb.destination_node_id = null;
      this.log('arrived_at_hospital', amb.id, `ambulance ${amb.id} at hospital ${m.hospitalId}`);
    }
  }

  private startTransport(m: Mission, amb: Ambulance, inc: Incident) {
    const candidates: HospitalCandidate[] = [];
    let best: { h: Hospital; time: number; steps: RouteStep[] } | null = null;
    for (const h of this.hospitals) {
      const free = h.total_capacity - h.occupied_capacity;
      if (!h.supported_categories.includes(inc.required_capability)) {
        candidates.push({ hospital_id: h.id, travel_time_min: null, available_capacity: free, note: `rejected: lacks ${inc.required_capability} capability` });
        continue;
      }
      if (free <= 0) {
        candidates.push({ hospital_id: h.id, travel_time_min: null, available_capacity: 0, note: 'rejected: no free beds' });
        continue;
      }
      const r = astar(this.graph, amb.current_node_id, h.node_id);
      if (!r) {
        candidates.push({ hospital_id: h.id, travel_time_min: null, available_capacity: free, note: 'rejected: no route' });
        continue;
      }
      candidates.push({ hospital_id: h.id, travel_time_min: r.total_time_min, available_capacity: free, note: `feasible: ${r.total_time_min.toFixed(1)} min` });
      if (!best || r.total_time_min < best.time - EPS) best = { h, time: r.total_time_min, steps: r.steps };
    }

    const decision = this.decisions.find((d) => d.incident_id === inc.id);
    if (!best) {
      if (m.phase !== 'WAITING_FOR_HOSPITAL') {
        m.phase = 'WAITING_FOR_HOSPITAL';
        this.log('waiting_for_bed', amb.id, `ambulance ${amb.id} waiting on scene: no suitable hospital bed`);
      }
      if (decision) {
        decision.hospital = { hospital_id: null, candidates, explanation: 'No feasible hospital: all suitable hospitals are full or unreachable. Waiting on scene.' };
      }
      return;
    }

    // Reserve the bed in this tick so no other ambulance can claim it.
    best.h.occupied_capacity += 1;
    m.hospitalId = best.h.id;
    m.phase = 'TO_HOSPITAL';
    this.loadRoute(m, best.steps);
    amb.status = 'TO_HOSPITAL';
    amb.destination_node_id = best.h.node_id;
    amb.destination_hospital_id = best.h.id;
    inc.status = 'TRANSPORTING';
    for (const c of candidates) if (c.hospital_id === best.h.id) c.note = `selected (${best.time.toFixed(1)} min)`;
    if (decision) {
      decision.hospital = {
        hospital_id: best.h.id,
        candidates,
        explanation: `Simulation estimate: ${best.h.name} is the fastest hospital with ${inc.required_capability} capability and a free bed (${best.time.toFixed(1)} min).`,
      };
    }
    this.log('transport_started', amb.id, `ambulance ${amb.id} -> ${best.h.name} (bed reserved)`);
  }

  private finish(m: Mission, amb: Ambulance, inc: Incident) {
    inc.status = 'RESOLVED';
    amb.status = 'AVAILABLE';
    amb.assigned_incident_id = null;
    amb.destination_hospital_id = null;
    amb.destination_node_id = null;
    if (m.hospitalId !== null) this.discharges.push({ at: this.timeMin + PATIENT_STAY_MIN, hospitalId: m.hospitalId });
    this.missions.delete(amb.id);
    this.log('incident_resolved', inc.id, `incident ${inc.id} handed over; ambulance ${amb.id} available`);
  }

  private loadRoute(m: Mission, steps: RouteStep[]) {
    m.steps = steps.map((s) => ({ ...s }));
    m.stepIndex = 0;
    m.stepLeft = m.steps[0]?.time_min ?? 0;
    const amb = this.ambulance(m.ambulanceId);
    amb.route = [amb.current_node_id, ...m.steps.map((s) => s.to_node)];
  }

  private updatePosition(m: Mission, amb: Ambulance) {
    const step = m.steps[m.stepIndex];
    amb.route = [amb.current_node_id, ...m.steps.slice(m.stepIndex).map((s) => s.to_node)];
    if (!step) {
      amb.position = null;
      return;
    }
    const a = this.graph.pos.get(step.from_node)!;
    const b = this.graph.pos.get(step.to_node)!;
    const t = step.time_min > EPS ? 1 - m.stepLeft / step.time_min : 1;
    amb.position = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  private log(type: string, entity: number | null, detail: string) {
    this.events.unshift({ id: `${this.id}-${++this.eventSeq}`, tick: this.tick, time_min: this.timeMin, event_type: type, entity_id: entity, detail });
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
  }

  private ambulance(id: number) {
    return this.ambulances.find((a) => a.id === id)!;
  }
  private incident(id: number) {
    return this.incidents.find((i) => i.id === id)!;
  }
  private hospital(id: number) {
    return this.hospitals.find((h) => h.id === id)!;
  }
}

function mean(v: number[]) {
  return v.reduce((a, b) => a + b, 0) / v.length;
}

/** Linear-interpolation percentile, same as numpy's default. */
export function percentile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = ((s.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
