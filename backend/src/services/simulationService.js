import { config as appConfig } from '../config/config.js';
import { AppError } from '../middleware/errorHandler.js';

const roomName = (id) => `simulation:${id}`;
const clone = (value) => structuredClone(value);
const byId = (items) => new Map(items.map((item) => [item.id, item]));

export function createSimulationService({
  aiService,
  io = null,
  tickIntervalMs = appConfig.simulationTickIntervalMs,
  logger = console,
} = {}) {
  if (!aiService) throw new Error('createSimulationService requires aiService');
  const snapshots = new Map();
  const timers = new Map();
  const running = new Set();

  const emit = (simulationId, event, payload) => {
    io?.to(roomName(simulationId)).emit(event, payload);
  };

  const cache = (state) => {
    snapshots.set(state.id, clone(state));
    return state;
  };

  const clearTimer = (id) => {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
  };

  const emitState = (state) => emit(state.id, 'simulation:state', state);

  function emitChanges(previous, next, { tick = false } = {}) {
    const simulationId = next.id;
    if (previous) {
      const emitEntityChanges = (oldItems, newItems, eventCreated, eventUpdated) => {
        const before = byId(oldItems);
        for (const item of newItems) {
          const old = before.get(item.id);
          if (!old) emit(simulationId, eventCreated, {
            simulation_id: simulationId,
            ...(eventCreated === 'ambulance:updated' ? { tick: next.tick } : {}),
            entity: item,
          });
          else if (JSON.stringify(old) !== JSON.stringify(item)) {
            emit(simulationId, eventUpdated, {
              simulation_id: simulationId,
              ...(eventUpdated === 'ambulance:updated' ? { tick: next.tick } : {}),
              entity: item,
            });
          }
        }
      };
      emitEntityChanges(previous.incidents, next.incidents, 'incident:created', 'incident:updated');
      emitEntityChanges(previous.ambulances, next.ambulances, 'ambulance:updated', 'ambulance:updated');
      emitEntityChanges(previous.city.roads, next.city.roads, 'road:updated', 'road:updated');
      emitEntityChanges(previous.hospitals, next.hospitals, 'hospital:updated', 'hospital:updated');

      const decisions = new Map(previous.decisions.map((item) => [`${item.tick}:${item.incident_id}`, item]));
      for (const decision of next.decisions) {
        const old = decisions.get(`${decision.tick}:${decision.incident_id}`);
        if (!old || JSON.stringify(old) !== JSON.stringify(decision)) {
          emit(simulationId, 'dispatch:decision', {
            simulation_id: simulationId, decision,
          });
        }
      }

      if (tick) {
        const oldEventIds = new Set(previous.events.map((event) => event.id));
        const newEvents = next.events.filter((event) => !oldEventIds.has(event.id));
        emit(simulationId, 'simulation:tick', {
          simulation_id: simulationId,
          tick: next.tick,
          time_min: next.time_min,
          status: next.status,
          events: newEvents,
        });
      }
    }
    cache(next);
    emitState(next);
  }

  async function scheduledStep(id) {
    timers.delete(id);
    if (!running.has(id)) return;
    const previous = snapshots.get(id);
    try {
      const next = await aiService.stepSimulation(id);
      emitChanges(previous, next, { tick: true });
      if (next.status === 'RUNNING' && running.has(id)) scheduleNext(id);
      else running.delete(id);
    } catch (error) {
      running.delete(id);
      emit(id, 'simulation:error', {
        simulation_id: id,
        code: error.code ?? 'SIMULATION_TICK_FAILED',
        message: error.message,
      });
      logger.error?.(`Simulation ${id} auto-step failed: ${error.message}`);
    }
  }

  function scheduleNext(id) {
    if (!running.has(id)) return;
    clearTimer(id);
    timers.set(id, setTimeout(() => void scheduledStep(id), tickIntervalMs));
  }

  return {
    setIo(nextIo) {
      io = nextIo;
    },

    async create(input = {}) {
      const state = await aiService.createSimulation(input);
      return cache(state);
    },

    async state(id) {
      return cache(await aiService.getSimulationState(id));
    },

    async start(id) {
      const state = cache(await aiService.startSimulation(id));
      if (state.status === 'RUNNING') {
        running.add(id);
        emitState(state);
        scheduleNext(id);
      } else {
        running.delete(id);
        clearTimer(id);
        emitState(state);
      }
      return state;
    },

    async pause(id) {
      running.delete(id);
      clearTimer(id);
      const state = cache(await aiService.pauseSimulation(id));
      emitState(state);
      return state;
    },

    async step(id) {
      running.delete(id);
      clearTimer(id);
      let previous = snapshots.get(id);
      if (!previous) previous = await aiService.getSimulationState(id);
      if (previous.status === 'RUNNING') {
        previous = await aiService.pauseSimulation(id);
        cache(previous);
      }
      const next = await aiService.stepSimulation(id);
      emitChanges(previous, next, { tick: true });
      return next;
    },

    async reset(id) {
      running.delete(id);
      clearTimer(id);
      const state = cache(await aiService.resetSimulation(id));
      emitState(state);
      return state;
    },

    async metrics(id) {
      return aiService.getSimulationMetrics(id);
    },

    async createIncident(id, input = {}) {
      if (typeof id !== 'string' || !id) {
        throw new AppError(400, 'INVALID_REQUEST', 'simulation_id is required.');
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new AppError(400, 'INVALID_REQUEST', 'Request body must be a JSON object.');
      }
      if (input.simulation_id !== id) {
        throw new AppError(400, 'INVALID_REQUEST', 'simulation_id must match the simulation in the request URL.');
      }
      const { simulation_id: _simulationId, ...pythonPayload } = input;
      const incident = await aiService.createIncident(id, pythonPayload);
      const previous = snapshots.get(id);
      const state = await aiService.getSimulationState(id);
      emitChanges(previous, state);
      if (!previous) emit(id, 'incident:created', { simulation_id: id, entity: incident });
      return incident;
    },

    async updateRoad(id, roadId, input = {}) {
      if (!Number.isInteger(roadId) || roadId < 0) {
        throw new AppError(400, 'INVALID_REQUEST', 'road id must be a non-negative integer.');
      }
      const road = await aiService.updateRoad(id, roadId, input);
      const previous = snapshots.get(id);
      const state = await aiService.getSimulationState(id);
      emitChanges(previous, state);
      if (!previous) emit(id, 'road:updated', { simulation_id: id, entity: road });
      return road;
    },

    async runEvaluation(input) {
      return aiService.runEvaluation(input);
    },

    async joinRoom(socket, id) {
      if (typeof id !== 'string' || !id) return;
      const state = await this.state(id);
      await socket.join(roomName(id));
      socket.emit('simulation:state', state);
    },

    leaveRoom(socket, id) {
      if (typeof id === 'string' && id) void socket.leave(roomName(id));
    },

    dispose() {
      for (const id of timers.keys()) clearTimer(id);
      running.clear();
      snapshots.clear();
    },
  };
}
