import { app } from './app.js';
import { config } from './config/config.js';

const server = app.listen(config.port, () => {
  console.log(`Backend listening on http://127.0.0.1:${config.port} (${config.nodeEnv})`);
  console.log(`Python AI service: ${config.aiServiceUrl}`);
});

function shutdown(signal) {
  console.log(`${signal} received; closing HTTP server.`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
