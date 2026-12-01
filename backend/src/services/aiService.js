import axios from 'axios';
import { config } from '../config/config.js';
import { AppError } from '../middleware/errorHandler.js';

const hasKeys = (value, keys) => value && typeof value === 'object'
  && keys.every((key) => Object.hasOwn(value, key));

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
      || !Array.isArray(data.decisions)) {
      throw this.#invalidResponse('dispatch');
    }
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

  async #get(path) {
    try {
      const response = await this.client.get(path);
      return response.data;
    } catch (error) {
      throw this.#mapError(error);
    }
  }

  async #post(path, payload) {
    try {
      const response = await this.client.post(path, payload);
      return response.data;
    } catch (error) {
      throw this.#mapError(error);
    }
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
      return new AppError(502, 'AI_SERVICE_ERROR',
        `AI service returned HTTP ${error.response.status}.`);
    }
    return new AppError(503, 'AI_SERVICE_UNAVAILABLE',
      'AI service is unavailable. Check that the Python service is running and reachable.');
  }
}

export const aiService = new AIService();
