import { describe, expect, it } from 'vitest';
import { DemoSimulation } from '../mock/engine';
import { applyUpdate } from './simulationReducer';

const base = () => new DemoSimulation('s1').snapshot();

describe('applyUpdate', () => {
  it('replaces the snapshot on a full state update', () => {
    const s = base();
    expect(applyUpdate(null, { type: 'state', state: s })).toBe(s);
  });

  it('preserves active incidents across incomplete same-or-newer snapshots and stale duplicate creation events', () => {
    const initial = base();
    const incident = {
      id: 91,
      node_id: 12,
      severity: 'HIGH' as const,
      created_at: 0,
      status: 'EN_ROUTE' as const,
      assigned_ambulance_id: 2,
      required_capability: 'general' as const,
    };
    const withIncident = applyUpdate(initial, { type: 'incident', incident })!;
    const incompleteSnapshot = { ...withIncident, tick: 1, incidents: [] };
    const afterSnapshot = applyUpdate(withIncident, { type: 'state', state: incompleteSnapshot })!;
    expect(afterSnapshot.incidents).toEqual([incident]);
    const duplicateCreate = applyUpdate(afterSnapshot, {
      type: 'incident', incident: { ...incident, status: 'PENDING', assigned_ambulance_id: null },
    })!;
    expect(duplicateCreate.incidents).toEqual([incident]);
  });

  it('ignores incremental updates before the first snapshot', () => {
    expect(applyUpdate(null, { type: 'tick', tick: 1, time_min: 1, status: 'RUNNING' })).toBeNull();
  });

  it('ignores older snapshots and delayed ambulance position or route patches', () => {
    const initial = base();
    const current = {
      ...initial,
      tick: 5,
      ambulances: initial.ambulances.map((ambulance, index) => index === 0
        ? { ...ambulance, current_node_id: 5, position: { x: 4, y: 3 }, route: [5, 6, 7] }
        : ambulance),
    };
    const staleState = { ...current, tick: 4 };
    expect(applyUpdate(current, { type: 'state', state: staleState })).toBe(current);
    expect(applyUpdate(current, {
      type: 'ambulance', tick: 4,
      ambulance: {
        ...current.ambulances[0], current_node_id: 99, position: { x: 99, y: 99 }, route: [99, 100],
      },
    })).toBe(current);
    expect(applyUpdate(current, {
      type: 'tick', tick: 4, time_min: 4, status: 'RUNNING',
    })).toBe(current);
  });

  it('applies tick updates and prepends events', () => {
    const s = base();
    const ev = { id: 'e1', tick: 3, time_min: 3, event_type: 'x', entity_id: null, detail: 'd' };
    const next = applyUpdate(s, { type: 'tick', tick: 3, time_min: 3, status: 'RUNNING', events: [ev] })!;
    expect(next.tick).toBe(3);
    expect(next.status).toBe('RUNNING');
    expect(next.events[0]).toEqual(ev);
  });

  it('upserts incidents, ambulances, hospitals and roads', () => {
    let s = base();
    const inc = {
      id: 99,
      node_id: 1,
      severity: 'LOW' as const,
      created_at: 0,
      status: 'PENDING' as const,
      assigned_ambulance_id: null,
      required_capability: 'general' as const,
    };
    s = applyUpdate(s, { type: 'incident', incident: inc })!;
    expect(s.incidents).toHaveLength(1);
    s = applyUpdate(s, { type: 'incident', incident: { ...inc, status: 'EN_ROUTE' } })!;
    expect(s.incidents).toHaveLength(1);
    expect(s.incidents[0].status).toBe('EN_ROUTE');

    s = applyUpdate(s, { type: 'ambulance', ambulance: { ...s.ambulances[0], status: 'TO_INCIDENT' } })!;
    expect(s.ambulances[0].status).toBe('TO_INCIDENT');

    s = applyUpdate(s, { type: 'hospital', hospital: { ...s.hospitals[0], occupied_capacity: 2 } })!;
    expect(s.hospitals[0].occupied_capacity).toBe(2);

    s = applyUpdate(s, { type: 'road', road: { ...s.city.roads[3], is_blocked: true } })!;
    expect(s.city.roads[3].is_blocked).toBe(true);
  });

  it('keeps the newest decision first and replaces duplicates', () => {
    let s = base();
    const d = { incident_id: 1, ambulance_id: 2, response_time_min: 3, route: null, candidates: [], explanation: 'a', tick: 5, policy: 'baseline' as const };
    s = applyUpdate(s, { type: 'decision', decision: d })!;
    s = applyUpdate(s, { type: 'decision', decision: { ...d, explanation: 'b' } })!;
    expect(s.decisions).toHaveLength(1);
    expect(s.decisions[0].explanation).toBe('b');
  });
});
