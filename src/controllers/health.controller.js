import { sendSuccess } from "../utils/apiResponse.js";
import { getDatabaseState } from "../config/db.js";

// GET / and GET /health — liveness + dependency status.
export function getHealth(req, res) {
  sendSuccess(res, {
    status: "ok",
    service: "pizzahub-server",
    database: getDatabaseState(),
    timestamp: new Date().toISOString(),
  });
}
