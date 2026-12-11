import { sendError } from "../utils/apiResponse.js";

// Central 404 handler for any request that matched no route.
export function notFound(req, res) {
  sendError(res, 404, `Route ${req.method} ${req.originalUrl} not found`);
}
