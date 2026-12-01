import { sendSuccess } from '../utils/response.js';

export function createSimulationController(service) {
  return {
    create: (req, res) => sendSuccess(res, service.create(req.body), {
      status: 201, message: 'Simulation session created.',
    }),
    start: (req, res) => sendSuccess(res, service.start(req.params.id)),
    pause: (req, res) => sendSuccess(res, service.pause(req.params.id)),
    step: (req, res) => sendSuccess(res, service.step(req.params.id)),
    state: (req, res) => sendSuccess(res, service.getState(req.params.id)),
    metrics: (req, res) => sendSuccess(res, service.metrics(req.params.id)),
  };
}
