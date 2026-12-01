import { sendError } from '../utils/response.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(err, _req, res, _next) {
  if (res.headersSent) return;

  if (err instanceof AppError) {
    return sendError(res, {
      status: err.status,
      code: err.code,
      message: err.message,
      details: err.details,
    });
  }

  if (err?.type === 'entity.parse.failed') {
    return sendError(res, {
      status: 400,
      code: 'INVALID_JSON',
      message: 'Request body must contain valid JSON.',
    });
  }

  if (err?.type === 'entity.too.large') {
    return sendError(res, {
      status: 413,
      code: 'REQUEST_TOO_LARGE',
      message: 'Request body is too large.',
    });
  }

  return sendError(res, {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected server error occurred.',
  });
}
