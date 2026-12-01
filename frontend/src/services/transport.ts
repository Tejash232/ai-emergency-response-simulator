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
import type { SimulationUpdate } from '../types/events';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'demo';

/**
 * Everything the dashboard needs from "the simulation". The browser only displays state
 * and sends commands; the engine behind the transport stays authoritative.
 *
 * - ApiTransport: Node/Express backend over HTTP + Socket.IO (the real system).
 * - MockTransport: an in-browser demo engine so the UI can be developed and demoed
 *   before the backend exists.
 */
export interface SimulationTransport {
  readonly kind: 'api' | 'mock';
  createSimulation(config: Partial<SimulationConfig>): Promise<SimulationState>;
  start(id: string): Promise<SimulationState>;
  pause(id: string): Promise<SimulationState>;
  step(id: string): Promise<SimulationState>;
  reset(id: string): Promise<SimulationState>;
  getState(id: string): Promise<SimulationState>;
  getMetrics(id: string): Promise<SimulationMetrics>;
  createIncident(id: string, input: CreateIncidentInput): Promise<Incident>;
  updateRoad(id: string, roadId: number, input: RoadUpdateInput): Promise<Road>;
  runEvaluation(req: EvaluationRequest): Promise<EvaluationResult>;
  /** Subscribe to live updates for one simulation. Returns an unsubscribe function. */
  subscribe(id: string, onUpdate: (u: SimulationUpdate) => void): () => void;
  onConnectionChange(cb: (status: ConnectionStatus) => void): () => void;
}
