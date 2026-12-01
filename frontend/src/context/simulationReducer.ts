import type { SimulationState } from '../types/domain';
import type { SimulationUpdate } from '../types/events';

const MAX_EVENTS = 300;
const MAX_DECISIONS = 100;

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
  if (update.type === 'state') return update.state;
  if (!state) return state;

  switch (update.type) {
    case 'tick': {
      const events = update.events?.length
        ? [...update.events, ...state.events].slice(0, MAX_EVENTS)
        : state.events;
      return { ...state, tick: update.tick, time_min: update.time_min, status: update.status, events };
    }
    case 'incident':
      return { ...state, incidents: upsert(state.incidents, update.incident) };
    case 'ambulance':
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
