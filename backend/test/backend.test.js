import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { test } from 'node:test';
import { AIService } from '../src/services/aiService.js';
import { createApp } from '../src/app.js';

const healthyAI = {
  health: async () => ({
    status: 'ok', service: 'ai-service',
    disclaimer: 'Simulation estimate on synthetic data. Not for real dispatch.',
  }),
};

async function listen(appOrHandler) {
  const server = typeof appOrHandler === 'function' && typeof appOrHandler.listen === 'function'
    ? appOrHandler.listen(0)
    : createHttpServer(appOrHandler).listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

async function withApp(t, options = {}) {
  const running = await listen(createApp({ aiService: healthyAI, ...options }));
  t.after(() => running.close());
  return running.baseUrl;
}

test('GET /api/health reports backend and Python AI service health', async (t) => {
  const baseUrl = await withApp(t);
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.data.aiService.service, 'ai-service');
  assert.match(body.data.disclaimer, /synthetic data/);
});

test('POST /api/simulations creates a unique isolated in-memory session', async (t) => {
  const baseUrl = await withApp(t);
  const create = () => fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Training run', metadata: { seed: 42 } }),
  });
  const first = await (await create()).json();
  const second = await (await create()).json();
  assert.equal(first.success, true);
  assert.notEqual(first.data.id, second.data.id);
  assert.match(first.data.id, /^[0-9a-f-]{36}$/i);
  assert.equal(first.data.status, 'created');
  assert.equal(first.data.integration.lifecycleConnected, false);
  assert.equal(first.data.incidentCount, 0);
});

test('simulation reads isolate sessions and unknown IDs return 404', async (t) => {
  const baseUrl = await withApp(t);
  const created = await fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  }).then((response) => response.json());
  const state = await fetch(`${baseUrl}/api/simulations/${created.data.id}/state`).then((r) => r.json());
  assert.equal(state.data.id, created.data.id);
  const missing = await fetch(`${baseUrl}/api/simulations/not-a-session/state`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'SIMULATION_NOT_FOUND');
  const missingAction = await fetch(`${baseUrl}/api/simulations/not-a-session/start`, { method: 'POST' });
  assert.equal(missingAction.status, 404);
});

test('lifecycle and metrics endpoints do not claim unsupported Python integration', async (t) => {
  const baseUrl = await withApp(t);
  const session = await fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  }).then((r) => r.json());
  const id = session.data.id;
  for (const [path, method] of [
    ['start', 'POST'], ['pause', 'POST'], ['step', 'POST'], ['metrics', 'GET'],
  ]) {
    const response = await fetch(`${baseUrl}/api/simulations/${id}/${path}`, { method });
    assert.equal(response.status, 501);
    assert.equal((await response.json()).error.code, 'SIMULATION_LIFECYCLE_UNAVAILABLE');
  }
});

test('incident creation validates input and can attach to an in-memory session', async (t) => {
  const baseUrl = await withApp(t);
  const session = await fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  }).then((r) => r.json());
  const response = await fetch(`${baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ simulationId: session.data.id, nodeId: 12, severity: 'high' }),
  });
  assert.equal(response.status, 201);
  const incident = (await response.json()).data;
  assert.equal(incident.simulationId, session.data.id);
  assert.equal(incident.severity, 'HIGH');
  assert.equal(incident.status, 'pending');

  const invalid = await fetch(`${baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodeId: -1, severity: 'urgent' }),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_REQUEST');
});

test('unknown routes, invalid JSON, and internal errors use safe error responses', async (t) => {
  const baseUrl = await withApp(t, { aiService: { health: async () => { throw new Error('private stack'); } } });
  const unknown = await fetch(`${baseUrl}/missing`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, 'ROUTE_NOT_FOUND');
  const invalidJson = await fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  });
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).error.code, 'INVALID_JSON');
  const internal = await fetch(`${baseUrl}/api/health`);
  assert.equal(internal.status, 500);
  const body = await internal.json();
  assert.equal(body.error.code, 'INTERNAL_ERROR');
  assert.equal(JSON.stringify(body).includes('private stack'), false);
});

test('Axios client calls only the existing Python endpoints and preserves request fields', async (t) => {
  const calls = [];
  const python = await listen((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      calls.push({ path: req.url, body: raw ? JSON.parse(raw) : undefined });
      res.setHeader('content-type', 'application/json');
      const data = {
        '/health': { status: 'ok', service: 'ai-service', disclaimer: 'Simulation estimate on synthetic data. Not for real dispatch.' },
        '/route/plan': { found: true, path: [0, 1], steps: [{ road_id: 1, from_node: 0, to_node: 1, distance: 1, time_min: 1.2 }], total_time_min: 1.2, total_distance: 1, nodes_expanded: 2, explanation: 'route', disclaimer: 'Simulation estimate on synthetic data. Not for real dispatch.' },
        '/dispatch/assign': { policy: 'baseline', current_tick: 1, decisions: [], disclaimer: 'Simulation estimate on synthetic data. Not for real dispatch.' },
        '/hospital/select': { hospital_id: null, travel_time_min: null, route: null, candidates: [], explanation: 'none', disclaimer: 'Simulation estimate on synthetic data. Not for real dispatch.' },
      }[req.url];
      res.end(JSON.stringify(data ?? {}));
    });
  });
  t.after(() => python.close());
  const client = new AIService({ baseURL: python.baseUrl, timeout: 1000 });
  const city = {
    nodes: [{ id: 0, x: 0, y: 0 }, { id: 1, x: 1, y: 0 }],
    roads: [{ id: 1, from_node: 0, to_node: 1, distance: 1, speed_limit: 50 }],
  };
  const routeRequest = { city, from_node: 0, to_node: 1 };
  const dispatchRequest = { city, policy: 'baseline', current_tick: 1, ambulances: [], incidents: [] };
  const hospitalRequest = { city, from_node: 0, required_capability: 'general', hospitals: [] };
  assert.equal((await client.health()).service, 'ai-service');
  assert.equal((await client.planRoute(routeRequest)).found, true);
  assert.equal((await client.assignDispatch(dispatchRequest)).current_tick, 1);
  assert.deepEqual((await client.selectHospital(hospitalRequest)).candidates, []);
  assert.deepEqual(calls.map((call) => call.path), [
    '/health', '/route/plan', '/dispatch/assign', '/hospital/select',
  ]);
  assert.deepEqual(calls[1].body, routeRequest);
  assert.deepEqual(calls[2].body, dispatchRequest);
  assert.deepEqual(calls[3].body, hospitalRequest);
});

test('AI connection failure, timeout, and malformed response are mapped explicitly', async (t) => {
  const closed = await listen((_req, res) => res.end('{}'));
  const unavailableUrl = closed.baseUrl;
  await closed.close();
  const unavailableClient = new AIService({ baseURL: unavailableUrl, timeout: 100 });
  await assert.rejects(unavailableClient.health(),
    (error) => error.status === 503 && error.code === 'AI_SERVICE_UNAVAILABLE');
  const baseUrl = await withApp(t, { aiService: unavailableClient });
  const healthResponse = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthResponse.status, 503);
  assert.equal((await healthResponse.json()).error.code, 'AI_SERVICE_UNAVAILABLE');

  const slow = await listen((_req, res) => setTimeout(() => res.end('{}'), 250));
  t.after(() => slow.close());
  await assert.rejects(new AIService({ baseURL: slow.baseUrl, timeout: 30 }).health(),
    (error) => error.status === 504 && error.code === 'AI_SERVICE_TIMEOUT');

  const malformed = await listen((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
  t.after(() => malformed.close());
  await assert.rejects(new AIService({ baseURL: malformed.baseUrl, timeout: 100 }).health(),
    (error) => error.status === 502 && error.code === 'AI_INVALID_RESPONSE');
});
