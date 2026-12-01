import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';

export function createSimulationRoutes(controller) {
  const router = Router();
  router.post('/', asyncHandler(controller.create));
  router.post('/:id/start', asyncHandler(controller.start));
  router.post('/:id/pause', asyncHandler(controller.pause));
  router.post('/:id/step', asyncHandler(controller.step));
  router.post('/:id/reset', asyncHandler(controller.reset));
  router.get('/:id/state', asyncHandler(controller.state));
  router.get('/:id/metrics', asyncHandler(controller.metrics));
  router.patch('/:id/roads/:roadId', asyncHandler(controller.updateRoad));
  return router;
}
