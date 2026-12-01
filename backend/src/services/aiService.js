import axios from 'axios';
import { config } from '../config/config.js';
import { AppError } from '../middleware/errorHandler.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasKeys = (value, keys) => isObject(value) && keys.every((key) => Object.hasOwn(value, key));
const isNumberOrNull = (value) => value === null || (typeof value === 'number' && Number.isFinite(value));

const STATE_ARRAYS = ['incidents', 'ambulances', 'hospitals', 'decisions', 'events'];
const METRIC_NUMBERS = [
  'simulated_minutes', 'incidents_total', 'served', 'resolved', 'unserved', 'expired',
  'still_pending', 'total_distance_km', 'mean_utilization', 'hospital_delayed_missions',
  'hospital_wait_min_total',
];

function validState(state) {
  if (!hasKeys(state, ['id', 'status', 'tick', 'time_min', 'config', 'city', ...STATE_ARRAYS])
    || typeof state.id !== 'string' || !['IDLE', 'RUNNING', 'PAUSED', 'FINISHED'].includes(state.status)
    || !Number.isInteger(state.tick) || typeof state.time_min !== 'number'
    || !hasKeys(state.config, ['scenario_id', 'policy', 'seed', 'tick_minutes',
      'incident_probability', 'automatic_incident_generation', 'traffic_change_probability', 'max_ticks'])
    || !hasKeys(state.city, ['nodes', 'roads']) || !Array.isArray(state.city.nodes)
    || !Array.isArray(state.city.roads) || STATE_ARRAYS.some((key) => !Array.isArray(state[key]))) return false;
  if (!state.city.nodes.every((node) => hasKeys(node, ['id', 'x', 'y', 'label']))) return false;
  if (!state.city.roads.every((road) => hasKeys(road, [
    'id', 'from_node', 'to_node', 'distance', 'speed_limit', 'traffic_factor', 'is_blocked',
  ]))) return false;
  if (!state.incidents.every((incident) => hasKeys(incident, [
    'id', 'node_id', 'severity', 'created_at', 'status', 'assigned_ambulance_id',
    'required_capability', 'response_time_min',
  ]))) return false;
  if (!state.ambulances.every((ambulance) => hasKeys(ambulance, [
    'id', 'current_node_id', 'status', 'capability', 'assigned_incident_id', 'position',
    'route', 'destination_node_id', 'destination_hospital_id',
  ]))) return false;
  if (!state.hospitals.every((hospital) => hasKeys(hospital, [
    'id', 'node_id', 'name', 'total_capacity', 'occupied_capacity', 'supported_categories',
  ]))) return false;
  if (!state.decisions.every((decision) => hasKeys(decision, [
    'incident_id', 'ambulance_id', 'response_time_min', 'route', 'candidates',
    'explanation', 'tick', 'policy', 'hospital',
  ]))) return false;
  return state.events.every((event) => hasKeys(event, [
    'id', 'tick', 'time_min', 'event_type', 'entity_id', 'detail',
  ]));
}

function validMetrics(metrics) {
  return hasKeys(metrics, [
    'policy', 'seed', ...METRIC_NUMBERS, 'median_response_min', 'mean_response_min',
    'p95_response_min', 'max_response_min', 'mean_response_by_severity',
    'distance_by_ambulance_km', 'utilization_by_ambulance', 'hospital_occupancy_ratio',
    'disclaimer',
  ]) && METRIC_NUMBERS.every((key) => typeof metrics[key] === 'number')
    && ['median_response_min', 'mean_response_min', 'p95_response_min', 'max_response_min',
      'hospital_occupancy_ratio'].every((key) => isNumberOrNull(metrics[key]))
    && isObject(metrics.mean_response_by_severity)
    && isObject(metrics.distance_by_ambulance_km)
    && isObject(metrics.utilization_by_ambulance)
    && typeof metrics.disclaimer === 'string';
}

function validIncident(incident) {
  return hasKeys(incident, ['id', 'node_id', 'severity', 'created_at', 'status',
    'assigned_ambulance_id', 'required_capability', 'response_time_min']);
}

function validRoad(road) {
  return hasKeys(road, ['id', 'from_node', 'to_node', 'distance', 'speed_limit',
    'traffic_factor', 'is_blocked']);
}

export class AIService {
  constructor({ baseURL = config.aiServiceUrl, timeout = config.aiServiceTimeoutMs, client } = {}) {
    this.client = client ?? axios.create({ baseURL, timeout });
  }

  async health() {
    const data = await this.#get('/health');
    if (!hasKeys(data, ['status', 'service', 'disclaimer'])
      || data.status !== 'ok' || data.service !== 'ai-service') {
      throw this.#invalidResponse('health');
    }
    return data;
  }

  async createSimulation(configInput) {
    return this.#state(await this.#post('/simulations', { config: configInput }), 'create simulation');
  }

  async startSimulation(id) {
    return this.#state(await this.#post(`/simulations/${encodeURIComponent(id)}/start`), 'start simulation');
  }

  async pauseSimulation(id) {
    return this.#state(await this.#post(`/simulations/${encodeURIComponent(id)}/pause`), 'pause simulation');
  }

  async stepSimulation(id) {
    return this.#state(await this.#post(`/simulations/${encodeURIComponent(id)}/step`), 'step simulation');
  }

  async resetSimulation(id) {
    return this.#state(await this.#post(`/simulations/${encodeURIComponent(id)}/reset`), 'reset simulation');
  }

  async getSimulationState(id) {
    return this.#state(await this.#get(`/simulations/${encodeURIComponent(id)}/state`), 'simulation state');
  }

  async getSimulationMetrics(id) {
    const data = await this.#get(`/simulations/${encodeURIComponent(id)}/metrics`);
    if (!validMetrics(data)) throw this.#invalidResponse('simulation metrics');
    return data;
  }

  async createIncident(id, input) {
    const data = await this.#post(`/simulations/${encodeURIComponent(id)}/incidents`, input);
    if (!validIncident(data)) throw this.#invalidResponse('incident');
    return data;
  }

  async updateRoad(id, roadId, input) {
    const data = await this.#patch(
      `/simulations/${encodeURIComponent(id)}/roads/${encodeURIComponent(roadId)}`, input,
    );
    if (!validRoad(data)) throw this.#invalidResponse('road');
    return data;
  }

  async runEvaluation(input) {
    const data = await this.#post('/evaluations', input, { timeout: 120_000 });
    if (!hasKeys(data, ['request', 'runs']) || !Array.isArray(data.runs)
      || !data.runs.every(validMetrics)) throw this.#invalidResponse('evaluation');
    return data;
  }

  async planRoute(payload) {
    const data = await this.#post('/route/plan', payload);
    if (!hasKeys(data, ['found', 'path', 'steps', 'total_time_min', 'total_distance',
      'nodes_expanded', 'explanation', 'disclaimer'])
      || typeof data.found !== 'boolean' || !Array.isArray(data.path) || !Array.isArray(data.steps)) {
      throw this.#invalidResponse('route planning');
    }
    return data;
  }

  async assignDispatch(payload) {
    const data = await this.#post('/dispatch/assign', payload);
    if (!hasKeys(data, ['policy', 'current_tick', 'decisions', 'disclaimer'])
      || !Array.isArray(data.decisions)) throw this.#invalidResponse('dispatch');
    return data;
  }

  async selectHospital(payload) {
    const data = await this.#post('/hospital/select', payload);
    if (!hasKeys(data, ['hospital_id', 'travel_time_min', 'route', 'candidates',
      'explanation', 'disclaimer']) || !Array.isArray(data.candidates)) {
      throw this.#invalidResponse('hospital selection');
    }
    return data;
  }

  #state(data, operation) {
    if (!validState(data)) throw this.#invalidResponse(operation);
    return data;
  }

  #invalidResponse(operation) {
    return new AppError(502, 'AI_INVALID_RESPONSE',
      `AI service returned an invalid ${operation} response.`);
  }

  #mapError(error) {
    if (error instanceof AppError) return error;
    if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
      return new AppError(504, 'AI_SERVICE_TIMEOUT', 'AI service request timed out.');
    }
    if (error?.response) {
      const payload = error.response.data;
      const upstreamCode = isObject(payload) && typeof payload.error === 'string'
        ? payload.error : 'ai_service_error';
      const code = upstreamCode.toUpperCase();
      const status = error.response.status === 404 ? 404
        : error.response.status === 409 ? 409
          : error.response.status === 422 ? 422 : 502;
      const details = isObject(payload) ? payload.detail : undefined;
      const message = typeof details === 'string' ? details
        : `AI service returned HTTP ${error.response.status}.`;
      return new AppError(status, code, message, details);
    }
    return new AppError(503, 'AI_SERVICE_UNAVAILABLE',
      'AI service is unavailable. Check that the Python service is running and reachable.');
  }

  async #get(path) {
    try {
      return (await this.client.get(path)).data;
    } catch (error) {
      throw this.#mapError(error);
    }
  }

  async #post(path, payload, options = undefined) {
    try {
      return (await this.client.post(path, payload, options)).data;
    } catch (error) {
      throw this.#mapError(error);
    }
  }

  async #patch(path, payload) {
    try {
      return (await this.client.patch(path, payload)).data;
    } catch (error) {
      throw this.#mapError(error);
    }
  }
}

export const aiService = new AIService();
