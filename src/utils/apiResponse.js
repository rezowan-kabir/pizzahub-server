// ---------------------------------------------------------------------------
// Central API response contract for the whole backend:
//   success -> { success: true,  data, message? }
//   error   -> { success: false, message, errors? }
// The frontend wrapper (pizzahub-client/src/lib/api.ts) unwraps `data`
// and throws ApiClientError with `message`/`errors` on failure.
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.errors = errors;
  }
}

export function sendSuccess(res, data, { status = 200, message } = {}) {
  const body = { success: true, data };
  if (message) body.message = message;
  res.status(status).json(body);
}

export function sendError(res, status, message, errors) {
  const body = { success: false, message };
  if (errors) body.errors = errors;
  res.status(status).json(body);
}

// Wraps async controllers so rejected promises reach the error handler
// instead of hanging the request.
export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
