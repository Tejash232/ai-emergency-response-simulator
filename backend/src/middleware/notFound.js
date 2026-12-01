import { sendError } from '../utils/response.js';

export function notFound(_req, res) {
  return sendError(res, {
    status: 404,
    code: 'ROUTE_NOT_FOUND',
    message: 'The requested API route does not exist.',
  });
}
