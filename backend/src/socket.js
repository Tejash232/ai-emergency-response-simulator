const roomName = (id) => `simulation:${id}`;

export function registerSocketHandlers(io, simulationService, logger = console) {
  io.on('connection', (socket) => {
    const join = async (payload) => {
      const id = payload?.simulation_id;
      if (typeof id !== 'string' || !id) return;
      try {
        await simulationService.joinRoom(socket, id);
      } catch (error) {
        socket.emit('simulation:error', {
          simulation_id: id,
          code: error.code ?? 'SIMULATION_SUBSCRIPTION_FAILED',
          message: error.message,
        });
        logger.warn?.(`Socket join rejected for simulation ${id}: ${error.message}`);
      }
    };
    const leave = (payload) => {
      const id = payload?.simulation_id;
      if (typeof id === 'string' && id) void socket.leave(roomName(id));
    };

    socket.on('simulation:join', join);
    socket.on('simulation:leave', leave);
    socket.once('disconnect', () => {
      socket.off('simulation:join', join);
      socket.off('simulation:leave', leave);
    });
  });
}
