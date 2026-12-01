import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient';
import { ApiTransport } from './apiTransport';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));

const state = {
  id: 'run-1', status: 'IDLE', tick: 0, time_min: 0,
  config: {
    scenario_id: 'grid-5x5', policy: 'optimal', seed: 3, tick_minutes: 1,
    incident_probability: 0.25, automatic_incident_generation: false,
    traffic_change_probability: 0.3, max_ticks: 240,
  },
  city: { nodes: [{ id: 0, x: 0, y: 0, label: '(0,0)' }], roads: [] },
  incidents: [],
  ambulances: [{
    id: 1, current_node_id: 0, status: 'TO_INCIDENT', capability: 'general',
    assigned_incident_id: 4, position: { x: 0.5, y: 0 }, route: [0, 1],
    destination_node_id: 1, destination_hospital_id: null,
  }],
  hospitals: [], decisions: [], events: [],
};
const metrics = {
  policy: 'optimal', seed: 3, simulated_minutes: 0, incidents_total: 0, served: 0,
  resolved: 0, unserved: 0, expired: 0, still_pending: 0, mean_response_min: null,
  median_response_min: null, p95_response_min: null, max_response_min: null,
  mean_response_by_severity: {}, total_distance_km: 0, distance_by_ambulance_km: {},
  mean_utilization: 0, utilization_by_ambulance: {}, hospital_delayed_missions: 0,
  hospital_wait_min_total: 0, hospital_occupancy_ratio: null,
};
const incident = {
  id: 4, node_id: 4, severity: 'HIGH', created_at: 0, status: 'PENDING',
  assigned_ambulance_id: null, required_capability: 'general', response_time_min: null,
};
const road = {
  id: 2, from_node: 0, to_node: 1, distance: 1, speed_limit: 50,
  traffic_factor: 1, is_blocked: false,
};
const evaluation = { request: { policies: ['optimal'], seeds: [3], ticks: 10 }, runs: [metrics] };

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(body === undefined ? '' : JSON.stringify(body)),
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('ApiTransport', () => {
  it('unwraps backend responses and maps commands to documented endpoints', async () => {
    const t = new ApiTransport();
    const responses = [state, state, state, state, state, state, metrics,
      incident, road, evaluation].map((data) => ({ success: true, message: 'ok', data }));
    const fetchFn = vi.fn().mockImplementation(() => {
      const body = responses.shift();
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(body)) });
    });
    vi.stubGlobal('fetch', fetchFn);

    expect((await t.createSimulation({
      policy: 'optimal', seed: 3, automatic_incident_generation: true,
    })).id).toBe('run-1');
    await t.start('run-1');
    await t.pause('run-1');
    await t.step('run-1');
    await t.reset('run-1');
    const currentState = await t.getState('run-1');
    expect(currentState.ambulances[0]).toMatchObject({
      position: { x: 0.5, y: 0 }, route: [0, 1],
    });
    expect((await t.getMetrics('run-1')).policy).toBe('optimal');
    expect((await t.createIncident('run-1', {
      node_id: 4, severity: 'HIGH', required_capability: 'general',
    })).id).toBe(4);
    expect((await t.updateRoad('run-1', 2, { is_blocked: true })).id).toBe(2);
    expect((await t.runEvaluation({ policies: ['optimal'], seeds: [3], ticks: 10 })).runs).toHaveLength(1);

    const calls = fetchFn.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url]);
    expect(calls).toEqual([
      ['POST', '/api/simulations'],
      ['POST', '/api/simulations/run-1/start'],
      ['POST', '/api/simulations/run-1/pause'],
      ['POST', '/api/simulations/run-1/step'],
      ['POST', '/api/simulations/run-1/reset'],
      ['GET', '/api/simulations/run-1/state'],
      ['GET', '/api/simulations/run-1/metrics'],
      ['POST', '/api/incidents'],
      ['PATCH', '/api/simulations/run-1/roads/2'],
      ['POST', '/api/evaluations'],
    ]);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({
      policy: 'optimal', seed: 3, automatic_incident_generation: true,
    });
    expect(JSON.parse(fetchFn.mock.calls[7][1].body)).toEqual({
      simulation_id: 'run-1', node_id: 4, severity: 'HIGH', required_capability: 'general',
    });
  });

  it('maps structured backend errors and rejects incompatible state responses', async () => {
    mockFetch(404, { success: false, error: { code: 'SIMULATION_NOT_FOUND', message: 'unknown id' } });
    const err = await new ApiTransport().getState('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(404);
    expect(err.code).toBe('SIMULATION_NOT_FOUND');

    mockFetch(200, { success: true, data: { id: 'x' } });
    const invalid = await new ApiTransport().getState('x').catch((e) => e);
    expect(invalid).toBeInstanceOf(ApiError);
    expect(invalid.status).toBe(502);
    expect(invalid.code).toBe('invalid_response');
  });

  it('reports network failures clearly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await new ApiTransport().getState('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('network');
  });
});
