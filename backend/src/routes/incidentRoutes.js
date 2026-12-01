import { Router } from 'express';

export function createIncidentRoutes(controller) {
  const router = Router();
  router.post('/', controller.create);
  return router;
}
