import dotenv from "dotenv";

// Load .env once, before any other module reads process.env.
dotenv.config();

export const NODE_ENV = process.env.NODE_ENV || "development";
export const PORT = Number(process.env.PORT) || 5000;
export const MONGODB_URL = process.env.MONGODB_URL;

// Explicit CORS allowlist. CLIENT_URL may contain multiple origins,
// comma-separated (e.g. "http://localhost:3000,https://pizzahub.vercel.app").
export const ALLOWED_ORIGINS = (
  process.env.CLIENT_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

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
