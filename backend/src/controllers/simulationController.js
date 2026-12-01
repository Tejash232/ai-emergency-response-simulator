import { sendSuccess } from '../utils/response.js';

export function createSimulationController(service) {
  return {
    create: async (req, res) => sendSuccess(res, await service.create(req.body), {
      status: 201, message: 'Simulation session created.',
    }),
    start: async (req, res) => sendSuccess(res, await service.start(req.params.id)),
    pause: async (req, res) => sendSuccess(res, await service.pause(req.params.id)),
    step: async (req, res) => sendSuccess(res, await service.step(req.params.id)),
    reset: async (req, res) => sendSuccess(res, await service.reset(req.params.id)),
    state: async (req, res) => sendSuccess(res, await service.state(req.params.id)),
    metrics: async (req, res) => sendSuccess(res, await service.metrics(req.params.id)),
    updateRoad: async (req, res) => sendSuccess(res,
      await service.updateRoad(req.params.id, Number(req.params.roadId), req.body)),
    evaluate: async (req, res) => sendSuccess(res, await service.runEvaluation(req.body)),
  };
}
