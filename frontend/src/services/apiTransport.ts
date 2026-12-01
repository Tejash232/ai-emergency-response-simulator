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
import { apiBaseUrl, request } from './apiClient';
import type { ConnectionStatus, SimulationTransport } from './transport';

type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Talks to the Node/Express backend (architecture doc, section 10).
 * Commands go over HTTP; live state arrives over Socket.IO.
 */
export class ApiTransport implements SimulationTransport {
  readonly kind = 'api' as const;
  private socket: AppSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private statusListeners = new Set<(s: ConnectionStatus) => void>();

  createSimulation(config: Partial<SimulationConfig>) {
    return request<SimulationState>('/api/simulations', { method: 'POST', body: config });
  }
  start(id: string) {
    return request<SimulationState>(`/api/simulations/${enc(id)}/start`, { method: 'POST' });
  }
  pause(id: string) {
    return request<SimulationState>(`/api/simulations/${enc(id)}/pause`, { method: 'POST' });
  }
  step(id: string) {
    return request<SimulationState>(`/api/simulations/${enc(id)}/step`, { method: 'POST' });
  }
  reset(id: string) {
    return request<SimulationState>(`/api/simulations/${enc(id)}/reset`, { method: 'POST' });
  }
  getState(id: string) {
    return request<SimulationState>(`/api/simulations/${enc(id)}/state`);
  }
  getMetrics(id: string) {
    return request<SimulationMetrics>(`/api/simulations/${enc(id)}/metrics`);
  }
  createIncident(id: string, input: CreateIncidentInput) {
    return request<Incident>('/api/incidents', {
      method: 'POST',
      body: { simulation_id: id, ...input },
    });
  }
  updateRoad(id: string, roadId: number, input: RoadUpdateInput) {
    return request<Road>(`/api/simulations/${enc(id)}/roads/${roadId}`, {
      method: 'PATCH',
      body: input,
    });
  }
  runEvaluation(req: EvaluationRequest) {
    // Evaluations replay several seeded runs, so allow a longer timeout.
    return request<EvaluationResult>('/api/evaluations', {
      method: 'POST',
      body: req,
      timeoutMs: 120_000,
    });
  }

  subscribe(id: string, onUpdate: (u: SimulationUpdate) => void): () => void {
    const socket = this.ensureSocket();
    const join = () => socket.emit('simulation:join', { simulation_id: id });
    const handlers: Partial<ServerToClientEvents> = {
      'simulation:state': (state) => state.id === id && onUpdate({ type: 'state', state }),
      'simulation:tick': (p) =>
        p.simulation_id === id &&
        onUpdate({
          type: 'tick',
          tick: p.tick,
          time_min: p.time_min,
          status: p.status,
          events: p.events,
        }),
      'incident:created': (incident) => onUpdate({ type: 'incident', incident }),
      'incident:updated': (incident) => onUpdate({ type: 'incident', incident }),
      'ambulance:updated': (ambulance) => onUpdate({ type: 'ambulance', ambulance }),
      'road:updated': (road) => onUpdate({ type: 'road', road }),
      'hospital:updated': (hospital) => onUpdate({ type: 'hospital', hospital }),
      'dispatch:decision': (decision) => onUpdate({ type: 'decision', decision }),
    };
    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event as keyof ServerToClientEvents, handler as never);
    }
    socket.on('connect', join);
    if (socket.connected) join();

    return () => {
      socket.emit('simulation:leave', { simulation_id: id });
      socket.off('connect', join);
      for (const [event, handler] of Object.entries(handlers)) {
        socket.off(event as keyof ServerToClientEvents, handler as never);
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

  private setStatus(s: ConnectionStatus) {
    this.status = s;
    this.statusListeners.forEach((cb) => cb(s));
  }
}

function enc(id: string) {
  return encodeURIComponent(id);
}
