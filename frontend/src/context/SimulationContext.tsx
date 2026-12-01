import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createTransport, type ConnectionStatus, type SimulationTransport } from '../services';
import type {
  CreateIncidentInput,
  RoadUpdateInput,
  SimulationConfig,
  SimulationState,
} from '../types/domain';
import { applyUpdate } from './simulationReducer';

export interface SimulationContextValue {
  transport: SimulationTransport;
  state: SimulationState | null;
  connection: ConnectionStatus;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  selectedIncidentId: number | null;
  selectIncident: (id: number | null) => void;
  createSimulation: (config: Partial<SimulationConfig>) => Promise<void>;
  start: () => Promise<void>;
  pause: () => Promise<void>;
  step: () => Promise<void>;
  reset: () => Promise<void>;
  createIncident: (input: CreateIncidentInput) => Promise<boolean>;
  updateRoad: (roadId: number, input: RoadUpdateInput) => Promise<void>;
}

export const SimulationContext = createContext<SimulationContextValue | null>(null);

const STORAGE_KEY = 'ers:simulationId';

interface Props {
  children: ReactNode;
  /** Inject a transport (tests); defaults to the one picked by VITE_DATA_SOURCE. */
  transport?: SimulationTransport;
  /** Create a default run on mount when none exists. */
  autoCreate?: boolean;
}

export function SimulationProvider({ children, transport: injected, autoCreate = true }: Props) {
  const transport = useMemo(() => injected ?? createTransport(), [injected]);
  const [state, setState] = useState<SimulationState | null>(null);
  const [connection, setConnection] = useState<ConnectionStatus>('connecting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIncidentId, selectIncident] = useState<number | null>(null);
  const simId = state?.id ?? null;
  const created = useRef(false);

  useEffect(() => transport.onConnectionChange(setConnection), [transport]);

  // Live updates for the active run.
  useEffect(() => {
    if (!simId) return;
    return transport.subscribe(simId, (u) => setState((s) => applyUpdate(s, u)));
  }, [transport, simId]);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError((e as Error).message || 'Something went wrong');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const createSimulation = useCallback(
    async (config: Partial<SimulationConfig>) => {
      const s = await run(() => transport.createSimulation(config));
      if (s) {
        setState(s);
        selectIncident(null);
        if (transport.kind === 'api') safeStore(s.id);
      }
    },
    [run, transport],
  );

  // On first mount: resume the last backend run if there is one, else create a new run.
  useEffect(() => {
    if (!autoCreate || created.current) return;
    created.current = true;
    void (async () => {
      const previous = transport.kind === 'api' ? safeLoad() : null;
      if (previous) {
        try {
          setState(await transport.getState(previous));
          return;
        } catch {
          /* fall through and create a fresh run */
        }
      }
      await createSimulation({});
    })();
  }, [autoCreate, transport, createSimulation]);

  const command = useCallback(
    (fn: (id: string) => Promise<SimulationState>) => async () => {
      if (!simId) return;
      const s = await run(() => fn(simId));
      if (s) setState(s);
    },
    [run, simId],
  );

  const value: SimulationContextValue = {
    transport,
    state,
    connection,
    busy,
    error,
    clearError: () => setError(null),
    selectedIncidentId,
    selectIncident,
    createSimulation,
    start: command((id) => transport.start(id)),
    pause: command((id) => transport.pause(id)),
    step: command((id) => transport.step(id)),
    reset: command((id) => transport.reset(id)),
    createIncident: async (input) => {
      if (!simId) return false;
      const inc = await run(() => transport.createIncident(simId, input));
      if (inc) setState((s) => applyUpdate(s, { type: 'incident', incident: inc }));
      return Boolean(inc);
    },
    updateRoad: async (roadId, input) => {
      if (!simId) return;
      const road = await run(() => transport.updateRoad(simId, roadId, input));
      if (road) setState((s) => applyUpdate(s, { type: 'road', road }));
    },
  };

  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
}

function safeStore(id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage unavailable */
  }
}

function safeLoad(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
