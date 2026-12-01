import { sendSuccess } from '../utils/response.js';

export function createIncidentController(service) {
  return {
    create: (req, res) => sendSuccess(res, service.createIncident(req.body), {
      status: 201, message: 'Incident recorded in memory.',
    }),
  };
}
