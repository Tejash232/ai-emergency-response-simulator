import { sendSuccess } from '../utils/response.js';

export function createIncidentController(service) {
  return {
    create: async (req, res) => sendSuccess(res, await service.createIncident(
      req.body?.simulation_id, req.body ?? {},
    ), {
      status: 201, message: 'Incident recorded in memory.',
    }),
  };
}
