import { ApiError, sendError } from "../utils/apiResponse.js";
import { redact } from "../utils/redact.js";
import { NODE_ENV } from "../config/env.js";

// Central error handler (MUST keep 4 parameters so Express treats it
// as error middleware). Every thrown/rejected error funnels through here.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status =
    err instanceof ApiError && err.status ? err.status : err.status || 500;

  // Log the full (redacted) details server-side; never expose internals
  // to clients in production.
  console.error(
    `[error] ${req.method} ${req.originalUrl}:`,
    redact(err?.stack || err?.message || err)
  );

  const message =
    NODE_ENV === "production" && status >= 500
      ? "Internal server error"
      : redact(err?.message || "Internal server error");

  sendError(res, status, message, err instanceof ApiError ? err.errors : undefined);
}
