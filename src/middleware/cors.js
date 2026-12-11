import cors from "cors";
import { ALLOWED_ORIGINS } from "../config/env.js";

// Explicit origin allowlist (no wildcard). Requests without an Origin
// header (curl, server-to-server) are allowed but receive no CORS headers,
// which is the correct behaviour for non-browser clients.
export const corsMiddleware = cors({
  origin: ALLOWED_ORIGINS,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
});
