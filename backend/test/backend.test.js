import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { test } from 'node:test';
import { Server } from 'socket.io';
import { io as socketClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { AIService } from '../src/services/aiService.js';
import { AppError } from '../src/middleware/errorHandler.js';
import { registerSocketHandlers } from '../src/socket.js';

const disclaimer = 'Simulation estimate on synthetic data. Not for real dispatch.';
const city = {
  nodes: [{ id: 0, x: 0, y: 0, label: '(0,0)' }, { id: 1, x: 1, y: 0, label: '(0,1)' }],
  roads: [{ id: 1, from_node: 0, to_node: 1, distance: 1, speed_limit: 50, traffic_factor: 1, is_blocked: false }],
};

function state(id, status = 'IDLE') {
  return {
    id, status, tick: 0, time_min: 0,
    config: {
      scenario_id: 'grid-5x5', policy: 'baseline', seed: 42, tick_minutes: 1,
      incident_probability: 0.25, automatic_incident_generation: false,
      traffic_change_probability: 0.3, max_ticks: 240,
    },
    city: structuredClone(city), incidents: [], ambulances: [], hospitals: [], decisions: [], events: [],
  };
}

function metrics(policy = 'baseline', seed = 42) {
  return {
    policy, seed, simulated_minutes: 0, incidents_total: 0, served: 0, resolved: 0,
    unserved: 0, expired: 0, still_pending: 0, mean_response_min: null,
    median_response_min: null, p95_response_min: null, max_response_min: null,
    mean_response_by_severity: {}, total_distance_km: 0, distance_by_ambulance_km: {},
    mean_utilization: 0, utilization_by_ambulance: {}, hospital_delayed_missions: 0,
    hospital_wait_min_total: 0, hospital_occupancy_ratio: 0, disclaimer,
  };
}

class PythonServiceDouble {
  constructor() {
    this.sessions = new Map();
    this.nextIncident = 1;
    this.createInput = null;
  }

  async health() { return { status: 'ok', service: 'ai-service', disclaimer }; }

  async createSimulation(input) {
    this.createInput = structuredClone(input);
    const result = state(`py-sim-${this.sessions.size + 1}`);
    result.config = { ...result.config, ...input };
    this.sessions.set(result.id, result);
    return structuredClone(result);
  }

  find(id) {
    const value = this.sessions.get(id);
    if (!value) throw new AppError(404, 'SIMULATION_NOT_FOUND', `unknown simulation id '${id}'`);
    return value;
  }

  async getSimulationState(id) { return structuredClone(this.find(id)); }
  async startSimulation(id) { const value = this.find(id); value.status = 'RUNNING'; return structuredClone(value); }
  async pauseSimulation(id) { const value = this.find(id); value.status = 'PAUSED'; return structuredClone(value); }
  async resetSimulation(id) {
    const value = state(id);
    value.status = 'IDLE';
    this.sessions.set(id, value);
    return structuredClone(value);
  }
  async stepSimulation(id) {
    const value = this.find(id);
    value.tick += 1;
    value.time_min = value.tick;
    value.status = value.status === 'RUNNING' ? 'RUNNING' : 'PAUSED';
    value.ambulances = [{
      id: 1, current_node_id: 0, status: 'TO_INCIDENT', capability: 'general',
      assigned_incident_id: 1, position: { x: 0.5, y: 0 }, route: [0, 1],
      destination_node_id: 1, destination_hospital_id: null,
    }];
    value.events.unshift({ id: `${id}-${value.tick}`, tick: value.tick,
      time_min: value.time_min, event_type: 'step', entity_id: null, detail: 'step' });
    return structuredClone(value);
  }
  async getSimulationMetrics(id) { this.find(id); return metrics(); }
  async createIncident(id, input) {
    const value = this.find(id);
    const incident = {
      id: this.nextIncident++, ...input, created_at: value.tick,
      status: 'PENDING', assigned_ambulance_id: null, response_time_min: null,
    };
    value.incidents.push(incident);
    value.events.unshift({ id: `${id}-incident-${incident.id}`, tick: value.tick,
      time_min: value.time_min, event_type: 'incident_created', entity_id: incident.id,
      detail: 'incident created' });
    return structuredClone(incident);
  }
  async updateRoad(id, roadId, input) {
    const value = this.find(id);
    const road = value.city.roads.find((candidate) => candidate.id === roadId);
    if (!road) {
      const error = new Error(`unknown road id ${roadId}`);
      error.status = 422;
      error.code = 'INVALID_ROAD';
      throw error;
    }
    Object.assign(road, input);
    return structuredClone(road);
  }
  async runEvaluation(input) {
    return { request: structuredClone(input), runs: input.policies.flatMap((policy) =>
      input.seeds.map((seed) => metrics(policy, seed))) };
  }
}

async function startBackend(t, { aiService = new PythonServiceDouble(), sockets = false } = {}) {
  const app = createApp({ aiService });
  const service = app.locals.simulationService;
  const server = createHttpServer(app);
  let io;
  if (sockets) {
    io = new Server(server, { cors: { origin: true } });
    service.setIo(io);
    registerSocketHandlers(io, service, { warn() {}, error() {} });
  }
  await new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  const close = async () => {
    service.dispose();
    if (io) await new Promise((resolve) => io.close(resolve));
    else await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  };
  t.after(close);
  return { baseUrl: `http://127.0.0.1:${address.port}`, app, server, io, service, aiService };
}

async function createSession(baseUrl, input = {}) {
  const response = await fetch(`${baseUrl}/api/simulations`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  return { response, body: await response.json() };
}

test('GET /api/health checks the Python service and returns the disclaimer', async (t) => {
  const { baseUrl } = await startBackend(t);
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.data.aiService.service, 'ai-service');
  assert.equal(body.data.disclaimer, disclaimer);
});

test('simulation lifecycle proxies authoritative state and rejects unknown IDs', async (t) => {
  const backend = await startBackend(t);
  const created = await createSession(backend.baseUrl, { policy: 'optimal', seed: 7 });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.data.status, 'IDLE');
  assert.deepEqual(backend.aiService.createInput, { policy: 'optimal', seed: 7 });
  const id = created.body.data.id;

  for (const [path, expected] of [['start', 'RUNNING'], ['pause', 'PAUSED']]) {
    const response = await fetch(`${backend.baseUrl}/api/simulations/${id}/${path}`, { method: 'POST' });
    assert.equal((await response.json()).data.status, expected);
  }
  const stepped = await fetch(`${backend.baseUrl}/api/simulations/${id}/step`, { method: 'POST' });
  assert.equal((await stepped.json()).data.tick, 1);
  const metricsResponse = await fetch(`${backend.baseUrl}/api/simulations/${id}/metrics`);
  assert.equal((await metricsResponse.json()).data.policy, 'baseline');
  const reset = await fetch(`${backend.baseUrl}/api/simulations/${id}/reset`, { method: 'POST' });
  assert.equal((await reset.json()).data.tick, 0);

  const missing = await fetch(`${backend.baseUrl}/api/simulations/unknown/state`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'SIMULATION_NOT_FOUND');
});

test('incident and road updates are proxied to the Python engine and evaluation preserves runs', async (t) => {
  const { baseUrl, aiService } = await startBackend(t);
  const { body } = await createSession(baseUrl, {});
  const id = body.data.id;
  const incidentResponse = await fetch(`${baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ simulation_id: id, node_id: 1, severity: 'HIGH', required_capability: 'general' }),
  });
  const incident = (await incidentResponse.json()).data;
  assert.equal(incidentResponse.status, 201);
  assert.equal(incident.node_id, 1);
  assert.equal(aiService.find(id).incidents.length, 1);

  const roadResponse = await fetch(`${baseUrl}/api/simulations/${id}/roads/1`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ is_blocked: true, traffic_factor: 2 }),
  });
  assert.equal((await roadResponse.json()).data.is_blocked, true);
  assert.equal(aiService.find(id).city.roads[0].traffic_factor, 2);

  const evaluationResponse = await fetch(`${baseUrl}/api/evaluations`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ policies: ['baseline', 'optimal'], seeds: [2, 3], ticks: 10 }),
  });
  const evaluation = (await evaluationResponse.json()).data;
  assert.equal(evaluation.runs.length, 4);
  assert.equal(evaluation.request.ticks, 10);
});

test('validation, unknown routes, and upstream failures use structured errors', async (t) => {
  const backend = await startBackend(t);
  const invalid = await fetch(`${backend.baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'INVALID_JSON');
  const unknown = await fetch(`${backend.baseUrl}/not-a-route`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, 'ROUTE_NOT_FOUND');

  const badPort = await new Promise((resolve) => {
    const probe = createHttpServer().listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
  const unavailable = new AIService({ baseURL: `http://127.0.0.1:${badPort}`, timeout: 100 });
  const failedBackend = await startBackend(t, { aiService: unavailable });
  const health = await fetch(`${failedBackend.baseUrl}/api/health`);
  assert.equal(health.status, 503);
  assert.equal((await health.json()).error.code, 'AI_SERVICE_UNAVAILABLE');
});

test('Axios proxy uses Python lifecycle paths and preserves request field names', async (t) => {
  const calls = [];
  const pythonState = state('python-session');
  const python = createHttpServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      calls.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : undefined });
      res.setHeader('content-type', 'application/json');
      let data = pythonState;
      if (req.url === '/health') data = { status: 'ok', service: 'ai-service', disclaimer };
      else if (req.url.endsWith('/metrics')) data = metrics();
      else if (req.url === '/evaluations') data = {
        request: { policies: ['baseline'], seeds: [1], ticks: 2 }, runs: [metrics('baseline', 1)],
      };
      else if (req.url.endsWith('/incidents')) data = {
        id: 1, node_id: 1, severity: 'HIGH', created_at: 0, status: 'PENDING',
        assigned_ambulance_id: null, required_capability: 'general', response_time_min: null,
      };
      else if (req.url.includes('/roads/')) data = city.roads[0];
      res.end(JSON.stringify(data));
    });
  });
  await new Promise((resolve) => python.listen(0, '127.0.0.1', resolve));
  const port = python.address().port;
  t.after(() => new Promise((resolve) => python.close(resolve)));
  const client = new AIService({ baseURL: `http://127.0.0.1:${port}`, timeout: 1000 });
  await client.health();
  await client.createSimulation({ policy: 'baseline', seed: 4, automatic_incident_generation: true });
  await client.startSimulation('python-session');
  await client.pauseSimulation('python-session');
  await client.stepSimulation('python-session');
  await client.resetSimulation('python-session');
  await client.getSimulationState('python-session');
  await client.getSimulationMetrics('python-session');
  await client.createIncident('python-session', {
    node_id: 1, severity: 'HIGH', required_capability: 'general',
  });
  await client.updateRoad('python-session', 1, { is_blocked: true });
  await client.runEvaluation({ policies: ['baseline'], seeds: [1], ticks: 2 });
  assert.deepEqual(calls.map(({ path }) => path), [
    '/health', '/simulations', '/simulations/python-session/start',
    '/simulations/python-session/pause', '/simulations/python-session/step',
    '/simulations/python-session/reset', '/simulations/python-session/state',
    '/simulations/python-session/metrics', '/simulations/python-session/incidents',
    '/simulations/python-session/roads/1', '/evaluations',
  ]);
  assert.deepEqual(calls[1].body, {
    config: { policy: 'baseline', seed: 4, automatic_incident_generation: true },
  });
  assert.deepEqual(calls[8].body, { node_id: 1, severity: 'HIGH', required_capability: 'general' });
  assert.deepEqual(calls[9].body, { is_blocked: true });
});

function waitFor(socket, event, predicate = () => true, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for Socket.IO event ${event}`));
    }, timeoutMs);
    const listener = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(payload);
    };
    socket.on(event, listener);
  });
}

test('Socket.IO joins isolated simulation rooms, broadcasts state and cleans up leave listeners', async (t) => {
  const backend = await startBackend(t, { sockets: true });
  const first = await createSession(backend.baseUrl, {});
  const second = await createSession(backend.baseUrl, {});
  const firstId = first.body.data.id;
  const secondId = second.body.data.id;
  const clientA = socketClient(backend.baseUrl, { transports: ['websocket'] });
  const clientB = socketClient(backend.baseUrl, { transports: ['websocket'] });
  t.after(() => { clientA.disconnect(); clientB.disconnect(); });
  await Promise.all([waitFor(clientA, 'connect'), waitFor(clientB, 'connect')]);

  const firstState = waitFor(clientA, 'simulation:state', (payload) => payload.id === firstId);
  const secondState = waitFor(clientB, 'simulation:state', (payload) => payload.id === secondId);
  clientA.emit('simulation:join', { simulation_id: firstId });
  clientB.emit('simulation:join', { simulation_id: secondId });
  await Promise.all([firstState, secondState]);

  const created = waitFor(clientA, 'incident:created', (payload) => payload.simulation_id === firstId);
  let leaked = false;
  const leakListener = (payload) => { if (payload.simulation_id === firstId) leaked = true; };
  clientB.on('incident:created', leakListener);
  await fetch(`${backend.baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ simulation_id: firstId, node_id: 1, severity: 'HIGH' }),
  });
  assert.equal((await created).entity.node_id, 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(leaked, false);
  clientB.off('incident:created', leakListener);

  const tickEvent = waitFor(clientA, 'simulation:tick', (payload) => payload.simulation_id === firstId);
  const ambulanceEvent = waitFor(clientA, 'ambulance:updated', (payload) => payload.simulation_id === firstId);
  await fetch(`${backend.baseUrl}/api/simulations/${firstId}/step`, { method: 'POST' });
  assert.equal((await tickEvent).tick, 1);
  assert.equal((await ambulanceEvent).tick, 1);
  clientA.emit('simulation:leave', { simulation_id: firstId });
  await new Promise((resolve) => setTimeout(resolve, 50));
  let afterLeave = false;
  const leaveListener = () => { afterLeave = true; };
  clientA.on('incident:created', leaveListener);
  await fetch(`${backend.baseUrl}/api/incidents`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ simulation_id: firstId, node_id: 0, severity: 'LOW' }),
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(afterLeave, false);
  clientA.off('incident:created', leaveListener);
});

test('AI timeout and malformed upstream shapes are returned as explicit errors', async (t) => {
  const slow = createHttpServer((_req, res) => setTimeout(() => res.end('{}'), 250));
  await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
  const timeoutClient = new AIService({ baseURL: `http://127.0.0.1:${slow.address().port}`, timeout: 30 });
  await assert.rejects(timeoutClient.health(), (error) => error.code === 'AI_SERVICE_TIMEOUT');
  t.after(() => new Promise((resolve) => slow.close(resolve)));

  const malformed = createHttpServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
  await new Promise((resolve) => malformed.listen(0, '127.0.0.1', resolve));
  const malformedClient = new AIService({ baseURL: `http://127.0.0.1:${malformed.address().port}`, timeout: 100 });
  await assert.rejects(malformedClient.getSimulationState('x'), (error) => error.code === 'AI_INVALID_RESPONSE');
  t.after(() => new Promise((resolve) => malformed.close(resolve)));
});
