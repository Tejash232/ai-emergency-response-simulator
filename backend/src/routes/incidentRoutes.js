import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';

export function createIncidentRoutes(controller) {
  const router = Router();
  router.post('/', asyncHandler(controller.create));
  return router;
}
