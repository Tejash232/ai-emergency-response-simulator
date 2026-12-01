import { io, type Socket } from 'socket.io-client';
import type {
  CreateIncidentInput,
  EvaluationRequest,
  EvaluationResult,
  Incident,
  Road,
  RoadUpdateInput,
  SimulationConfig,
  SimulationMetrics,
  SimulationState,
} from '../types/domain';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  SimulationUpdate,
} from '../types/events';
import { ApiError, apiBaseUrl, request } from './apiClient';
import type { ConnectionStatus, SimulationTransport } from './transport';

type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type RecordValue = Record<string, unknown>;

const object = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function has(value: unknown, fields: string[]): value is RecordValue {
  return object(value) && fields.every((field) => Object.prototype.hasOwnProperty.call(value, field));
}
const arrayOf = (value: unknown, fields: string[]) => Array.isArray(value)
  && value.every((item) => has(item, fields));

function contractError(contract: string): ApiError {
  return new ApiError(`Backend returned an invalid ${contract} response`, 502, 'invalid_response');
}

function simulationState(value: unknown): SimulationState {
  if (!has(value, ['id', 'status', 'tick', 'time_min', 'config', 'city', 'incidents',
    'ambulances', 'hospitals', 'decisions', 'events'])
    || typeof value.id !== 'string'
    || !['IDLE', 'RUNNING', 'PAUSED', 'FINISHED'].includes(String(value.status))
    || !Number.isInteger(value.tick) || typeof value.time_min !== 'number'
    || !has(value.config, ['scenario_id', 'policy', 'seed', 'tick_minutes',
      'incident_probability', 'automatic_incident_generation', 'traffic_change_probability', 'max_ticks'])
    || !has(value.city, ['nodes', 'roads'])
    || !arrayOf(value.city.nodes, ['id', 'x', 'y', 'label'])
    || !arrayOf(value.city.roads, ['id', 'from_node', 'to_node', 'distance',
      'speed_limit', 'traffic_factor', 'is_blocked'])
    || !arrayOf(value.incidents, ['id', 'node_id', 'severity', 'created_at', 'status',
      'assigned_ambulance_id', 'required_capability'])
    || !arrayOf(value.ambulances, ['id', 'current_node_id', 'status', 'capability',
      'assigned_incident_id', 'position', 'route', 'destination_node_id', 'destination_hospital_id'])
    || !arrayOf(value.hospitals, ['id', 'node_id', 'name', 'total_capacity',
      'occupied_capacity', 'supported_categories'])
    || !arrayOf(value.decisions, ['incident_id', 'ambulance_id', 'response_time_min',
      'route', 'candidates', 'explanation', 'tick', 'policy', 'hospital'])
    || !arrayOf(value.events, ['id', 'tick', 'time_min', 'event_type', 'entity_id', 'detail'])) {
    throw contractError('simulation state');
  }
  return value as unknown as SimulationState;
}

function incident(value: unknown): Incident {
  if (!has(value, ['id', 'node_id', 'severity', 'created_at', 'status',
    'assigned_ambulance_id', 'required_capability'])) throw contractError('incident');
  return value as unknown as Incident;
}

function road(value: unknown): Road {
  if (!has(value, ['id', 'from_node', 'to_node', 'distance', 'speed_limit',
    'traffic_factor', 'is_blocked'])) throw contractError('road');
  return value as unknown as Road;
}

function metrics(value: unknown): SimulationMetrics {
  if (!has(value, ['policy', 'seed', 'simulated_minutes', 'incidents_total', 'served',
    'resolved', 'unserved', 'expired', 'still_pending', 'mean_response_min',
    'median_response_min', 'p95_response_min', 'max_response_min',
    'mean_response_by_severity', 'total_distance_km', 'distance_by_ambulance_km',
    'mean_utilization', 'utilization_by_ambulance', 'hospital_delayed_missions',
    'hospital_wait_min_total', 'hospital_occupancy_ratio'])) {
    throw contractError('simulation metrics');
  }
  return value as unknown as SimulationMetrics;
}

function evaluation(value: unknown): EvaluationResult {
  if (!has(value, ['request', 'runs']) || !has(value.request, ['policies', 'seeds', 'ticks'])
    || !Array.isArray(value.runs)) throw contractError('evaluation');
  return {
    request: value.request as unknown as EvaluationRequest,
    runs: value.runs.map(metrics),
  };
}

/** HTTP commands and room-scoped live updates from the Express backend. */
export class ApiTransport implements SimulationTransport {
  readonly kind = 'api' as const;
  private socket: AppSocket | null = null;
  private subscriptions = 0;
  private status: ConnectionStatus = 'disconnected';
  private statusListeners = new Set<(s: ConnectionStatus) => void>();

  async createSimulation(config: Partial<SimulationConfig>) {
    return simulationState(await request<unknown>('/api/simulations', { method: 'POST', body: config }));
  }
  async start(id: string) {
    return simulationState(await request<unknown>(`/api/simulations/${enc(id)}/start`, { method: 'POST' }));
  }
  async pause(id: string) {
    return simulationState(await request<unknown>(`/api/simulations/${enc(id)}/pause`, { method: 'POST' }));
  }
  async step(id: string) {
    return simulationState(await request<unknown>(`/api/simulations/${enc(id)}/step`, { method: 'POST' }));
  }
  async reset(id: string) {
    return simulationState(await request<unknown>(`/api/simulations/${enc(id)}/reset`, { method: 'POST' }));
  }
  async getState(id: string) {
    return simulationState(await request<unknown>(`/api/simulations/${enc(id)}/state`));
  }
  async getMetrics(id: string) {
    return metrics(await request<unknown>(`/api/simulations/${enc(id)}/metrics`));
  }
  async createIncident(id: string, input: CreateIncidentInput) {
    return incident(await request<unknown>('/api/incidents', {
      method: 'POST', body: { simulation_id: id, ...input },
    }));
  }
  async updateRoad(id: string, roadId: number, input: RoadUpdateInput) {
    return road(await request<unknown>(`/api/simulations/${enc(id)}/roads/${roadId}`, {
      method: 'PATCH', body: input,
    }));
  }
  async runEvaluation(req: EvaluationRequest) {
    return evaluation(await request<unknown>('/api/evaluations', {
      method: 'POST', body: req, timeoutMs: 120_000,
    }));
  }

  subscribe(id: string, onUpdate: (u: SimulationUpdate) => void): () => void {
    const socket = this.ensureSocket();
    this.subscriptions += 1;
    const join = () => socket.emit('simulation:join', { simulation_id: id });
    const handlers: Partial<ServerToClientEvents> = {
      'simulation:state': (state) => state.id === id && onUpdate({ type: 'state', state }),
      'simulation:tick': (payload) => payload.simulation_id === id && onUpdate({
        type: 'tick', tick: payload.tick, time_min: payload.time_min,
        status: payload.status, events: payload.events,
      }),
      'incident:created': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'incident', incident: payload.entity }),
      'incident:updated': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'incident', incident: payload.entity }),
      'ambulance:updated': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'ambulance', ambulance: payload.entity, tick: payload.tick }),
      'road:updated': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'road', road: payload.entity }),
      'hospital:updated': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'hospital', hospital: payload.entity }),
      'dispatch:decision': (payload) => payload.simulation_id === id
        && onUpdate({ type: 'decision', decision: payload.decision }),
    };
    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event as keyof ServerToClientEvents, handler as never);
    }
    socket.on('connect', join);
    if (socket.connected) join();

    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      socket.emit('simulation:leave', { simulation_id: id });
      socket.off('connect', join);
      for (const [event, handler] of Object.entries(handlers)) {
        socket.off(event as keyof ServerToClientEvents, handler as never);
      }
      this.subscriptions = Math.max(0, this.subscriptions - 1);
      if (this.subscriptions === 0 && this.socket === socket) {
        socket.disconnect();
        this.socket = null;
        this.setStatus('disconnected');
      }
    };
  }

  onConnectionChange(cb: (s: ConnectionStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => this.statusListeners.delete(cb);
  }

  private ensureSocket(): AppSocket {
    if (this.socket) return this.socket;
    this.setStatus('connecting');
    const base = apiBaseUrl();
    const socket: AppSocket = base
      ? io(base, { transports: ['websocket', 'polling'] })
      : io({ transports: ['websocket', 'polling'] });
    socket.on('connect', () => this.setStatus('connected'));
    socket.on('disconnect', () => this.setStatus('disconnected'));
    socket.on('connect_error', () => this.setStatus('disconnected'));
    this.socket = socket;
    return socket;
  }

  private setStatus(status: ConnectionStatus) {
    this.status = status;
    this.statusListeners.forEach((listener) => listener(status));
  }
}

function enc(id: string) {
  return encodeURIComponent(id);
}
