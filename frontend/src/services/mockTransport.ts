import { DemoSimulation } from '../mock/engine';
import type {
  CreateIncidentInput,
  EvaluationRequest,
  EvaluationResult,
  RoadUpdateInput,
  SimulationConfig,
  SimulationMetrics,
} from '../types/domain';
import type { SimulationUpdate } from '../types/events';
import type { ConnectionStatus, SimulationTransport } from './transport';

/** Real-time interval between demo ticks while running. */
export const DEMO_TICK_INTERVAL_MS = 600;

/**
 * Demo transport backed by the in-browser DemoSimulation. Keeps the same async contract
 * as ApiTransport so the UI cannot tell them apart.
 */
export class MockTransport implements SimulationTransport {
  readonly kind = 'mock' as const;
  private sims = new Map<string, DemoSimulation>();
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private listeners = new Map<string, Set<(u: SimulationUpdate) => void>>();
  private seq = 0;

  constructor(private readonly tickIntervalMs = DEMO_TICK_INTERVAL_MS) {}

  async createSimulation(config: Partial<SimulationConfig>) {
    const id = `demo-${++this.seq}`;
    const sim = new DemoSimulation(id, config);
    this.sims.set(id, sim);
    return sim.snapshot();
  }

  async start(id: string) {
    const sim = this.sim(id);
    if (sim.status === 'FINISHED') return sim.snapshot();
    sim.status = 'RUNNING';
    if (!this.timers.has(id)) {
      this.timers.set(
        id,
        setInterval(() => {
          sim.step();
          if (sim.status === 'FINISHED' || sim.status === 'IDLE') this.stopTimer(id);
          this.emit(id);
        }, this.tickIntervalMs),
      );
    }
    return this.emit(id);
  }

  async pause(id: string) {
    const sim = this.sim(id);
    this.stopTimer(id);
    if (sim.status === 'RUNNING') sim.status = 'PAUSED';
    return this.emit(id);
  }

  async step(id: string) {
    const sim = this.sim(id);
    this.stopTimer(id);
    if (sim.status === 'RUNNING') sim.status = 'PAUSED';
    sim.step();
    if (sim.status === 'IDLE') sim.status = 'PAUSED';
    return this.emit(id);
  }

  async reset(id: string) {
    this.stopTimer(id);
    this.sim(id).reset();
    return this.emit(id);
  }

  async getState(id: string) {
    return this.sim(id).snapshot();
  }

  async getMetrics(id: string) {
    return this.sim(id).metrics();
  }

  async createIncident(id: string, input: CreateIncidentInput) {
    const inc = this.sim(id).addIncident(input);
    this.emit(id);
    return { ...inc };
  }

  async updateRoad(id: string, roadId: number, input: RoadUpdateInput) {
    const road = this.sim(id).updateRoad(roadId, input);
    this.emit(id);
    return { ...road };
  }

  async runEvaluation(req: EvaluationRequest): Promise<EvaluationResult> {
    const runs: SimulationMetrics[] = [];
    for (const policy of req.policies) {
      for (const seed of req.seeds) {
        const sim = new DemoSimulation(`eval-${policy}-${seed}`, { policy, seed, max_ticks: req.ticks });
        for (let t = 0; t < req.ticks; t++) sim.step();
        runs.push(sim.metrics());
      }
      // Yield so the UI stays responsive between policies.
      await new Promise((r) => setTimeout(r, 0));
    }
    return { request: req, runs };
  }

  subscribe(id: string, onUpdate: (u: SimulationUpdate) => void) {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(onUpdate);
    return () => {
      set!.delete(onUpdate);
    };
  }

  onConnectionChange(cb: (s: ConnectionStatus) => void) {
    cb('demo');
    return () => {};
  }

  /** Stop all timers (used by tests and on page unload). */
  dispose() {
    for (const id of [...this.timers.keys()]) this.stopTimer(id);
  }

  private emit(id: string) {
    const state = this.sim(id).snapshot();
    this.listeners.get(id)?.forEach((cb) => cb({ type: 'state', state }));
    return state;
  }

  private stopTimer(id: string) {
    const t = this.timers.get(id);
    if (t) clearInterval(t);
    this.timers.delete(id);
  }

  private sim(id: string) {
    const sim = this.sims.get(id);
    if (!sim) throw new Error(`Unknown simulation ${id}`);
    return sim;
  }
}
