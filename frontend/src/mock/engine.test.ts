import { describe, expect, it } from 'vitest';
import { DemoSimulation, percentile } from './engine';

function runFor(sim: DemoSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('DemoSimulation', () => {
  it('is deterministic for the same seed and policy', () => {
    const a = new DemoSimulation('a', { seed: 7 });
    const b = new DemoSimulation('b', { seed: 7 });
    runFor(a, 120);
    runFor(b, 120);
    expect(a.metrics()).toEqual(b.metrics());
  });

  it('generates the same incidents for every policy on a seed', () => {
    const ids = (policy: 'baseline' | 'random') => {
      const s = new DemoSimulation(policy, { seed: 3, policy });
      runFor(s, 100);
      return s.incidents.map((i) => [i.node_id, i.severity, i.created_at]);
    };
    expect(ids('baseline')).toEqual(ids('random'));
  });

  it('serves a single incident end to end and frees the ambulance', () => {
    const sim = new DemoSimulation('one', { incident_probability: 0, traffic_change_probability: 0, max_ticks: null });
    const inc = sim.addIncident({ node_id: 2, severity: 'CRITICAL', required_capability: 'general' });
    runFor(sim, 60);
    expect(inc.status).toBe('RESOLVED');
    expect(inc.response_time_min).toBeGreaterThan(0);
    expect(sim.ambulances.every((a) => a.status === 'AVAILABLE')).toBe(true);
    const d = sim.decisions.find((x) => x.incident_id === inc.id)!;
    expect(d.ambulance_id).not.toBeNull();
    expect(d.candidates.length).toBe(5);
    expect(d.hospital?.hospital_id).not.toBeNull();
    // Bed is still occupied (patient stay is 60 min after handover).
    expect(sim.hospitals.reduce((a, h) => a + h.occupied_capacity, 0)).toBe(1);
  });

  it('never assigns one ambulance to two incidents', () => {
    const sim = new DemoSimulation('x', { incident_probability: 0, traffic_change_probability: 0 });
    for (let n = 0; n < 8; n++) sim.addIncident({ node_id: n, severity: 'HIGH', required_capability: 'general' });
    sim.step();
    const assigned = sim.incidents.map((i) => i.assigned_ambulance_id).filter((x) => x !== null);
    expect(new Set(assigned).size).toBe(assigned.length);
    expect(assigned.length).toBe(5); // five ambulances in the fleet
  });

  it('prioritises critical over low severity when ambulances are scarce', () => {
    const sim = new DemoSimulation('p', { incident_probability: 0, traffic_change_probability: 0 });
    for (let n = 0; n < 5; n++) sim.addIncident({ node_id: n, severity: 'LOW', required_capability: 'general' });
    const critical = sim.addIncident({ node_id: 24, severity: 'CRITICAL', required_capability: 'general' });
    sim.step();
    expect(critical.assigned_ambulance_id).not.toBeNull();
  });

  it('only sends trauma-capable units to trauma incidents', () => {
    const sim = new DemoSimulation('t', { incident_probability: 0, traffic_change_probability: 0 });
    const inc = sim.addIncident({ node_id: 0, severity: 'HIGH', required_capability: 'trauma' });
    sim.step();
    const amb = sim.ambulances.find((a) => a.id === inc.assigned_ambulance_id)!;
    expect(amb.capability).toBe('trauma');
  });

  it('respects road closures and traffic updates', () => {
    const sim = new DemoSimulation('r');
    const road = sim.updateRoad(0, { is_blocked: true, traffic_factor: 2 });
    expect(road.is_blocked).toBe(true);
    expect(road.traffic_factor).toBe(2);
    expect(() => sim.updateRoad(0, { traffic_factor: 0.5 })).toThrow();
    expect(() => sim.updateRoad(9999, { is_blocked: true })).toThrow();
  });

  it('finishes at max_ticks and resets cleanly', () => {
    const sim = new DemoSimulation('f', { max_ticks: 10 });
    runFor(sim, 15);
    expect(sim.status).toBe('FINISHED');
    expect(sim.tick).toBe(10);
    sim.reset();
    expect(sim.tick).toBe(0);
    expect(sim.status).toBe('IDLE');
    expect(sim.incidents).toHaveLength(0);
  });

  it('never overfills a hospital', () => {
    const sim = new DemoSimulation('cap', { seed: 11, incident_probability: 0.6 });
    for (let t = 0; t < 240; t++) {
      sim.step();
      for (const h of sim.hospitals) expect(h.occupied_capacity).toBeLessThanOrEqual(h.total_capacity);
    }
  });
});

describe('percentile', () => {
  it('matches numpy linear interpolation', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([1, 2, 3, 4], 50)).toBeCloseTo(2.5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBeCloseTo(9.55);
  });
});
