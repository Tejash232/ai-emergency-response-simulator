import dotenv from 'dotenv';

dotenv.config();

const port = Number.parseInt(process.env.PORT ?? '4000', 10);
const aiTimeoutMs = Number.parseInt(process.env.AI_SERVICE_TIMEOUT_MS ?? '5000', 10);
const tickIntervalMs = Number.parseInt(process.env.SIMULATION_TICK_INTERVAL_MS ?? '600', 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

if (!Number.isInteger(aiTimeoutMs) || aiTimeoutMs < 1) {
  throw new Error('AI_SERVICE_TIMEOUT_MS must be a positive integer');
}

if (!Number.isInteger(tickIntervalMs) || tickIntervalMs < 50) {
  throw new Error('SIMULATION_TICK_INTERVAL_MS must be an integer of at least 50');
}

export const config = Object.freeze({
  port,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  aiServiceUrl: (process.env.AI_SERVICE_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  aiServiceTimeoutMs: aiTimeoutMs,
  simulationTickIntervalMs: tickIntervalMs,
});
