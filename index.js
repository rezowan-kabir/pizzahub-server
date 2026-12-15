import { PORT, validateEnv } from "./src/config/env.js";
import app from "./src/app.js";
import { connectToMongoDB, disconnectFromMongoDB } from "./src/config/db.js";

// Preserved from the original entry point for backwards compatibility.
export { connectToMongoDB, disconnectFromMongoDB };

// Startup order: validate env -> connect to MongoDB -> listen.
async function startServer() {
  if (!validateEnv()) {
    process.exit(1);
  }

  try {
    await connectToMongoDB();
  } catch {
    console.error(
      "[server] Startup aborted: could not connect to MongoDB. " +
        "Check MONGODB_URL in your .env file.",
    );
    process.exit(1);
  }

  const server = app.listen(PORT, () => {
    console.log(`[server] pizzahub-server listening on port ${PORT}`);
  });

  // Graceful shutdown: stop accepting requests, close MongoDB, exit 0.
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
          err instanceof Error ? err.message : err,
        );
      }
      clearTimeout(forceExit);
      process.exit(0);
    });

    // Drop keep-alive connections so server.close() can finish.
    server.closeAllConnections?.();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
