import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { app } from './app.js';
import { config } from './config/config.js';
import { registerSocketHandlers } from './socket.js';

const server = createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST', 'PATCH'] },
});
const simulationService = app.locals.simulationService;
simulationService.setIo(io);
registerSocketHandlers(io, simulationService);

server.listen(config.port, () => {
  console.log(`Backend listening on http://127.0.0.1:${config.port} (${config.nodeEnv})`);
  console.log(`Python AI service: ${config.aiServiceUrl}`);
});

function shutdown(signal) {
  console.log(`${signal} received; closing backend and Socket.IO.`);
  simulationService.dispose();
  io.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
