import type {
  Ambulance,
  DispatchDecision,
  Hospital,
  Incident,
  Road,
  SimEvent,
  SimulationState,
} from './domain';

/**
 * Socket.IO events pushed by the backend (architecture doc, section 10).
 * `simulation:state` carries a full snapshot; the others are incremental patches.
 */
export interface ServerToClientEvents {
  'simulation:state': (state: SimulationState) => void;
  'simulation:tick': (payload: {
    simulation_id: string;
    tick: number;
    time_min: number;
    status: SimulationState['status'];
    events?: SimEvent[];
  }) => void;
  'incident:created': (payload: ScopedUpdate<Incident>) => void;
  'incident:updated': (payload: ScopedUpdate<Incident>) => void;
  'ambulance:updated': (payload: ScopedUpdate<Ambulance> & { tick: number }) => void;
  'road:updated': (payload: ScopedUpdate<Road>) => void;
  'hospital:updated': (payload: ScopedUpdate<Hospital>) => void;
  'dispatch:decision': (payload: ScopedUpdate<DispatchDecision, 'decision'>) => void;
  'simulation:error': (payload: { simulation_id: string; code: string; message: string }) => void;
}

export type ScopedUpdate<T, K extends string = 'entity'> = {
  simulation_id: string;
} & Record<K, T>;

export interface ClientToServerEvents {
  'simulation:join': (payload: { simulation_id: string }) => void;
  'simulation:leave': (payload: { simulation_id: string }) => void;
}

/** Normalised update the store reducer understands, regardless of transport. */
export type SimulationUpdate =
  | { type: 'state'; state: SimulationState }
  | {
      type: 'tick';
      tick: number;
      time_min: number;
      status: SimulationState['status'];
      events?: SimEvent[];
    }
  | { type: 'incident'; incident: Incident }
  | { type: 'ambulance'; ambulance: Ambulance; tick?: number }
  | { type: 'road'; road: Road }
  | { type: 'hospital'; hospital: Hospital }
  | { type: 'decision'; decision: DispatchDecision };
