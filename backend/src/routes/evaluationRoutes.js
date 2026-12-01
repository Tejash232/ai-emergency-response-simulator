import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';

export function createEvaluationRoutes(controller) {
  const router = Router();
  router.post('/', asyncHandler(controller.evaluate));
  return router;
}
