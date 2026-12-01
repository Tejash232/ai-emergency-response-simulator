import express from 'express';
import cors from 'cors';
import { aiService as defaultAIService } from './services/aiService.js';
import { createSimulationController } from './controllers/simulationController.js';
import { createIncidentController } from './controllers/incidentController.js';
import { createSimulationRoutes } from './routes/simulationRoutes.js';
import { createIncidentRoutes } from './routes/incidentRoutes.js';
import { createEvaluationRoutes } from './routes/evaluationRoutes.js';
import { createSimulationService } from './services/simulationService.js';
import { AppError, errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import { sendSuccess } from './utils/response.js';

export function createApp({ aiService = defaultAIService, simulationService = null } = {}) {
  const app = express();
  const sessions = simulationService ?? createSimulationService({ aiService });
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res, next) => {
    try {
      const ai = await aiService.health();
      return sendSuccess(res, {
        status: 'ok',
        service: 'application-backend',
        aiService: { status: ai.status, service: ai.service },
        disclaimer: ai.disclaimer,
      });
    } catch (error) {
      if (error instanceof AppError) {
        error.details = { ...(error.details ?? {}), backendStatus: 'ok', aiServiceStatus: 'unavailable' };
      }
      return next(error);
    }
  });

  app.use('/api/simulations', createSimulationRoutes(createSimulationController(sessions)));
  app.use('/api/incidents', createIncidentRoutes(createIncidentController(sessions)));
  app.use('/api/evaluations', createEvaluationRoutes(createSimulationController(sessions)));
  app.use(notFound);
  app.use(errorHandler);
  app.locals.simulationService = sessions;
  return app;
}

export const app = createApp();
