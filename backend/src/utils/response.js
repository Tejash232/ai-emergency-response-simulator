export function sendSuccess(res, data, { status = 200, message = 'Request completed' } = {}) {
  return res.status(status).json({ success: true, message, data });
}

export function sendError(res, { status = 500, code = 'INTERNAL_ERROR', message, details } = {}) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return res.status(status).json({ success: false, error });
}
