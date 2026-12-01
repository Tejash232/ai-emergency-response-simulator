import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './apiClient';
import { ApiTransport } from './apiTransport';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));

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
  it('maps commands to the documented endpoints', async () => {
    const t = new ApiTransport();
    const fetchFn = mockFetch(200, { id: 'run-1' });
    await t.createSimulation({ policy: 'optimal', seed: 3 });
    await t.start('run-1');
    await t.pause('run-1');
    await t.step('run-1');
    await t.getState('run-1');
    await t.getMetrics('run-1');
    await t.createIncident('run-1', { node_id: 4, severity: 'HIGH', required_capability: 'general' });

    const calls = fetchFn.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url]);
    expect(calls).toEqual([
      ['POST', '/api/simulations'],
      ['POST', '/api/simulations/run-1/start'],
      ['POST', '/api/simulations/run-1/pause'],
      ['POST', '/api/simulations/run-1/step'],
      ['GET', '/api/simulations/run-1/state'],
      ['GET', '/api/simulations/run-1/metrics'],
      ['POST', '/api/incidents'],
    ]);
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ policy: 'optimal', seed: 3 });
    expect(JSON.parse(fetchFn.mock.calls[6][1].body)).toEqual({
      simulation_id: 'run-1',
      node_id: 4,
      severity: 'HIGH',
      required_capability: 'general',
    });
  });

  it('raises ApiError with the backend error code', async () => {
    mockFetch(422, { error: 'unknown_node', detail: 'node 99' });
    const err = await new ApiTransport().getState('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.code).toBe('unknown_node');
  });

  it('reports network failures clearly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await new ApiTransport().getState('x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('network');
  });
});
