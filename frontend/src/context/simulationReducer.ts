import type { SimulationState } from '../types/domain';
import type { SimulationUpdate } from '../types/events';

const MAX_EVENTS = 300;
const MAX_DECISIONS = 100;
const INCIDENT_PROGRESS: Record<SimulationState['incidents'][number]['status'], number> = {
  PENDING: 0,
  UNASSIGNED: 1,
  ASSIGNED: 2,
  EN_ROUTE: 3,
  ARRIVED: 4,
  TRANSPORTING: 5,
  RESOLVED: 6,
};

function upsert<T extends { id: number }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

/**
 * Applies one live update to the current snapshot. Full `state` updates replace the
 * snapshot; incremental ones patch it. Updates for an unknown run are ignored.
 */
export function applyUpdate(
  state: SimulationState | null,
  update: SimulationUpdate,
): SimulationState | null {
  if (update.type === 'state') {
    if (state && (state.id !== update.state.id || update.state.tick < state.tick)) return state;
    if (!state) return update.state;
    const next = new Map(update.state.incidents.map((incident) => [incident.id, incident]));
    for (const existing of state.incidents) {
      const incoming = next.get(existing.id);
      if (!incoming) next.set(existing.id, existing);
      else if (INCIDENT_PROGRESS[incoming.status] < INCIDENT_PROGRESS[existing.status]) {
        next.set(existing.id, existing);
      }
    }
    return { ...update.state, incidents: [...next.values()] };
  }
  if (!state) return state;

  switch (update.type) {
    case 'tick': {
      if (update.tick < state.tick) return state;
      const events = update.events?.length
        ? [...update.events, ...state.events].slice(0, MAX_EVENTS)
        : state.events;
      return { ...state, tick: update.tick, time_min: update.time_min, status: update.status, events };
    }
    case 'incident': {
      const existing = state.incidents.find((incident) => incident.id === update.incident.id);
      if (existing && INCIDENT_PROGRESS[update.incident.status] < INCIDENT_PROGRESS[existing.status]) {
        return state;
      }
      return { ...state, incidents: upsert(state.incidents, update.incident) };
    }
    case 'ambulance':
      if (update.tick !== undefined && update.tick < state.tick) return state;
      return { ...state, ambulances: upsert(state.ambulances, update.ambulance) };
    case 'hospital':
      return { ...state, hospitals: upsert(state.hospitals, update.hospital) };
    case 'road':
      return { ...state, city: { ...state.city, roads: upsert(state.city.roads, update.road) } };
    case 'decision': {
      const rest = state.decisions.filter(
        (d) => !(d.incident_id === update.decision.incident_id && d.tick === update.decision.tick),
      );
      return { ...state, decisions: [update.decision, ...rest].slice(0, MAX_DECISIONS) };
    }
  }
}
