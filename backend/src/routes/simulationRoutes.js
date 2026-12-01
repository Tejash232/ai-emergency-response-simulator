import { Router } from 'express';

export function createSimulationRoutes(controller) {
  const router = Router();
  router.post('/', controller.create);
  router.post('/:id/start', controller.start);
  router.post('/:id/pause', controller.pause);
  router.post('/:id/step', controller.step);
  router.get('/:id/state', controller.state);
  router.get('/:id/metrics', controller.metrics);
  return router;
}
