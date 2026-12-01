import { v4 as uuidv4 } from 'uuid';
import { AppError } from '../middleware/errorHandler.js';

const sessions = new Map();
const severities = new Set(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const capabilities = new Set(['general', 'trauma', 'cardiac', 'pediatric']);

function requireObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'INVALID_REQUEST', `${name} must be a JSON object.`);
  }
}

function findSession(id) {
  const session = sessions.get(id);
  if (!session) throw new AppError(404, 'SIMULATION_NOT_FOUND', `Simulation '${id}' was not found.`);
  return session;
}

function lifecycleUnavailable(action) {
  throw new AppError(501, 'SIMULATION_LIFECYCLE_UNAVAILABLE',
    `Cannot ${action} this simulation: the Python service does not expose simulation lifecycle operations.`,
    { requiredPythonOperations: ['create', 'start', 'pause', 'step', 'state', 'metrics'] });
}

export const simulationService = {
  create(input = {}) {
    requireObject(input, 'Request body');
    const name = input.name ?? 'Untitled simulation';
    if (typeof name !== 'string' || name.trim().length < 1 || name.length > 120) {
      throw new AppError(400, 'INVALID_REQUEST', 'name must be a non-empty string of at most 120 characters.');
    }
    if (input.metadata !== undefined
      && (!input.metadata || typeof input.metadata !== 'object' || Array.isArray(input.metadata))) {
      throw new AppError(400, 'INVALID_REQUEST', 'metadata must be a JSON object when provided.');
    }
    const now = new Date().toISOString();
    const session = {
      id: uuidv4(),
      name: name.trim(),
      status: 'created',
      createdAt: now,
      updatedAt: now,
      metadata: input.metadata ?? {},
      incidents: [],
      integration: {
        engine: 'python-ai-service',
        lifecycleConnected: false,
        message: 'Session metadata only; Python simulation lifecycle is not exposed.',
      },
    };
    sessions.set(session.id, session);
    return this.getState(session.id);
  },

  getState(id) {
    const session = findSession(id);
    return structuredClone({ ...session, incidentCount: session.incidents.length });
  },

  start(id) {
    findSession(id);
    lifecycleUnavailable('start');
  },

  pause(id) {
    findSession(id);
    lifecycleUnavailable('pause');
  },

  step(id) {
    findSession(id);
    lifecycleUnavailable('step');
  },

  metrics(id) {
    findSession(id);
    lifecycleUnavailable('retrieve metrics for');
  },

  createIncident(input = {}) {
    requireObject(input, 'Request body');
    const { simulationId, nodeId, severity, requiredCapability = 'general', description = '' } = input;
    if (simulationId !== undefined && typeof simulationId !== 'string') {
      throw new AppError(400, 'INVALID_REQUEST', 'simulationId must be a string when provided.');
    }
    const session = simulationId === undefined ? undefined : findSession(simulationId);
    if (!Number.isInteger(nodeId) || nodeId < 0) {
      throw new AppError(400, 'INVALID_REQUEST', 'nodeId must be a non-negative integer.');
    }
    const normalizedSeverity = typeof severity === 'string' ? severity.toUpperCase() : '';
    if (!severities.has(normalizedSeverity)) {
      throw new AppError(400, 'INVALID_REQUEST', 'severity must be LOW, MEDIUM, HIGH, or CRITICAL.');
    }
    const normalizedCapability = typeof requiredCapability === 'string'
      ? requiredCapability.toLowerCase() : '';
    if (!capabilities.has(normalizedCapability)) {
      throw new AppError(400, 'INVALID_REQUEST', 'requiredCapability must be general, trauma, cardiac, or pediatric.');
    }
    if (typeof description !== 'string' || description.length > 500) {
      throw new AppError(400, 'INVALID_REQUEST', 'description must be a string of at most 500 characters.');
    }
    const incident = {
      id: uuidv4(),
      simulationId: session?.id ?? null,
      nodeId,
      severity: normalizedSeverity,
      requiredCapability: normalizedCapability,
      description,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    if (session) {
      session.incidents.push(incident);
      session.updatedAt = incident.createdAt;
    }
    return structuredClone(incident);
  },
};
