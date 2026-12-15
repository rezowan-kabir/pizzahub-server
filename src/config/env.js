import dotenv from "dotenv";

// Load .env once, before any other module reads process.env.
dotenv.config();

export const NODE_ENV = process.env.NODE_ENV || "development";
export const PORT = Number(process.env.PORT) || 5000;
export const MONGODB_URL = process.env.MONGODB_URL;

// ---------------------------------------------------------------------------
// Better Auth JWT verification (issued by the Next.js auth server).
// Defaults match the client's local defaults (BETTER_AUTH_URL /
// NEXT_PUBLIC_BASE_URL = http://localhost:3000) — keep them in sync:
//   issuer/audience MUST equal the client's BETTER_AUTH_URL
//   jwksUrl        = {BETTER_AUTH_URL}/api/auth/jwks
// ---------------------------------------------------------------------------
export const AUTH_JWKS_URL =
  process.env.AUTH_JWKS_URL || "http://localhost:3000/api/auth/jwks";
export const AUTH_ISSUER = process.env.AUTH_ISSUER || "http://localhost:3000";
export const AUTH_AUDIENCE = process.env.AUTH_AUDIENCE || AUTH_ISSUER;

// Explicit CORS allowlist. CLIENT_URL may contain multiple origins,
// comma-separated (e.g. "http://localhost:3000,https://pizzahub.vercel.app").
export const ALLOWED_ORIGINS = (
  process.env.CLIENT_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// ---------------------------------------------------------------------------
// ImgBB image hosting (https://api.imgbb.com). The key stays on the server:
// it is read here and only ever sent to ImgBB, never returned to a client
// or written to a log. Optional — without it the image upload endpoints
// answer 503 until a key is added to .env.
// ---------------------------------------------------------------------------
export const IMGBB_API_KEY = process.env.IMGBB_API_KEY || "";
export const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
// Hard ceiling for one uploaded image regardless of the .env configuration.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Validate required variables at startup. Returns false when something
// is missing so the entry point can abort before touching the network.
export function validateEnv() {
  const missing = [];
  if (!MONGODB_URL) missing.push("MONGODB_URL");

  if (missing.length > 0) {
    console.error(
      `[config] Missing required environment variable(s): ${missing.join(", ")}. ` +
        "Add them to your .env file (see .env.example)."
    );
    return false;
  }
  return true;
}
