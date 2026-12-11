import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";

dotenv.config();

// ---------------------------------------------------------------------------
// Configuration (read once, validated before anything starts)
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 5000;
const MONGODB_URL = process.env.MONGODB_URL;

// Explicit CORS allowlist. CLIENT_URL may contain multiple origins,
// comma-separated (e.g. "http://localhost:3000,https://pizzahub.vercel.app").
const ALLOWED_ORIGINS = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (!MONGODB_URL) {
  console.error(
    "[config] Missing required environment variable: MONGODB_URL. " +
      "Add it to your .env file (see .env.example)."
  );
  process.exit(1);
}

// Strip credentials before logging anything that might contain a URI.
function redact(value) {
  return String(value).replace(/\/\/[^@\s]+@/g, "//***@");
}

// ---------------------------------------------------------------------------
// MongoDB connection
// ---------------------------------------------------------------------------
const client = new MongoClient(MONGODB_URL);
let databaseState = "disconnected";

export async function connectToMongoDB() {
  try {
    await client.connect();
    await client.db().command({ ping: 1 });
    databaseState = "connected";
    console.log("[db] Successfully connected to MongoDB.");
    return client;
  } catch (err) {
    databaseState = "disconnected";
    console.error(
      "[db] Failed to connect to MongoDB:",
      redact(err instanceof Error ? err.message : err)
    );
    throw err;
  }
}

// Call this only when your application terminates.
export async function disconnectFromMongoDB() {
  await client.close();
  databaseState = "disconnected";
  console.log("[db] MongoDB connection closed.");
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------
const app = express();

app.disable("x-powered-by");
app.use(express.json());
app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Health check
app.get("/", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "pizzahub-server",
    database: databaseState,
    timestamp: new Date().toISOString(),
  });
});

// 404 handler for unknown routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.originalUrl} not found`,
  });
});

// Central error handler (must keep 4 args so Express treats it as an error middleware)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("[error]", redact(err?.stack || err?.message || err));
  res.status(err.status || 500).json({
    success: false,
    message:
      process.env.NODE_ENV === "production"
        ? "Internal server error"
        : redact(err?.message || "Internal server error"),
  });
});

// ---------------------------------------------------------------------------
// Startup: connect to MongoDB FIRST, then listen
// ---------------------------------------------------------------------------
async function startServer() {
  try {
    await connectToMongoDB();
  } catch {
    console.error(
      "[server] Startup aborted: could not connect to MongoDB. " +
        "Check MONGODB_URL in your .env file."
    );
    process.exit(1);
  }

  const server = app.listen(PORT, () => {
    console.log(`[server] pizzahub-server listening on port ${PORT}`);
  });

  // Graceful shutdown
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received, shutting down gracefully...`);

    const forceExit = setTimeout(() => {
      console.error("[server] Forced shutdown: timeout exceeded.");
      process.exit(1);
    }, 10000);
    forceExit.unref?.();

    server.close(async () => {
      try {
        await disconnectFromMongoDB();
      } catch (err) {
        console.error(
          "[server] Error while closing MongoDB connection:",
          redact(err instanceof Error ? err.message : err)
        );
      }
      clearTimeout(forceExit);
      process.exit(0);
    });

    // Drop keep-alive connections so server.close() can finish
    server.closeAllConnections?.();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
