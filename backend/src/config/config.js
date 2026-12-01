import dotenv from 'dotenv';

dotenv.config();

const port = Number.parseInt(process.env.PORT ?? '5000', 10);
const aiTimeoutMs = Number.parseInt(process.env.AI_SERVICE_TIMEOUT_MS ?? '5000', 10);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

if (!Number.isInteger(aiTimeoutMs) || aiTimeoutMs < 1) {
  throw new Error('AI_SERVICE_TIMEOUT_MS must be a positive integer');
}

export const config = Object.freeze({
  port,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  aiServiceUrl: (process.env.AI_SERVICE_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  aiServiceTimeoutMs: aiTimeoutMs,
});
