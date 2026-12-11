import { MongoClient } from "mongodb";
import { MONGODB_URL } from "./env.js";
import { redact } from "../utils/redact.js";

// Some connection strings are copied with empty query options
// (e.g. "...&compressors="), which the MongoDB driver rejects at parse time.
// Operate on the query string only so the rest of the URI is never
// re-serialized or altered. Never log the URI.
export function sanitizeMongoUrl(url) {
  const queryIndex = url.indexOf("?");
  if (queryIndex === -1) return url;
  const base = url.slice(0, queryIndex);
  const params = url
    .slice(queryIndex + 1)
    .split("&")
    .filter((param) => {
      const eqIndex = param.indexOf("=");
      return eqIndex > 0 && param.slice(eqIndex + 1).trim().length > 0;
    });
  if (params.length === 0) return base;
  return `${base}?${params.join("&")}`;
}

// Single shared MongoClient instance (one connection pool per process).
let client = null;
let databaseState = "disconnected";

export async function connectToMongoDB() {
  try {
    client = new MongoClient(sanitizeMongoUrl(MONGODB_URL));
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
  if (!client) return;
  await client.close();
  client = null;
  databaseState = "disconnected";
  console.log("[db] MongoDB connection closed.");
}

// Accessor for future models/services. Throws when not connected so
// misuse fails loudly instead of silently returning undefined.
export function getDb() {
  if (!client) {
    throw new Error(
      "MongoDB is not connected. Call connectToMongoDB() during startup first."
    );
  }
  return client.db();
}

// Used by the health endpoint.
export function getDatabaseState() {
  return databaseState;
}
