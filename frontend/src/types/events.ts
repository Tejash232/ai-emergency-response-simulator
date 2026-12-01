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
  'incident:created': (incident: Incident) => void;
  'incident:updated': (incident: Incident) => void;
  'ambulance:updated': (ambulance: Ambulance) => void;
  'road:updated': (road: Road) => void;
  'hospital:updated': (hospital: Hospital) => void;
  'dispatch:decision': (decision: DispatchDecision) => void;
}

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
  | { type: 'ambulance'; ambulance: Ambulance }
  | { type: 'road'; road: Road }
  | { type: 'hospital'; hospital: Hospital }
  | { type: 'decision'; decision: DispatchDecision };
