import express from "express";
import { corsMiddleware } from "./middleware/cors.js";
import routes from "./routes/index.js";
import { notFound } from "./middleware/notFound.js";
import { errorHandler } from "./middleware/errorHandler.js";

// Express app assembly — no side effects on import (safe for tests),
// the entry point (index.js) decides when to connect and listen.
const app = express();

app.disable("x-powered-by");
app.use(express.json());
app.use(corsMiddleware);

app.use(routes);

// Order matters: 404 first, then the error handler.
app.use(notFound);
app.use(errorHandler);

export default app;
