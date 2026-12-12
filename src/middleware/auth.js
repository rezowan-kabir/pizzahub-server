import { createRemoteJWKSet, jwtVerify } from "jose";
import { AUTH_AUDIENCE, AUTH_ISSUER, AUTH_JWKS_URL } from "../config/env.js";
import { getDb } from "../config/db.js";
import { ApiError } from "../utils/apiResponse.js";

// ---------------------------------------------------------------------------
// JWT authentication for the Express API.
//
// Tokens are issued by Better Auth's `jwt` plugin inside the Next.js app
// (pizzahub-client/src/lib/auth.ts) and fetched by the browser through
// `GET /api/auth/token`. This middleware:
//
//   1. verifies the signature against the issuer's JWKS (remote key set,
//      auto-refreshed by jose — handles key rotation),
//   2. verifies `iss`/`aud` (AUTH_ISSUER / AUTH_AUDIENCE must equal the
//      client's BETTER_AUTH_URL) and `exp`,
//   3. reloads the user from MongoDB — role and isBlocked always come from
//      the database, never from the token or the request body, so privilege
//      changes and blocks take effect immediately.
//
// The request body is never trusted for identity: `userId` comes from the
// signed `sub` claim only.
// ---------------------------------------------------------------------------

let jwks = null;

function getJwks() {
  // jose caches keys and refetches when it sees an unknown `kid`.
  if (!jwks) jwks = createRemoteJWKSet(new URL(AUTH_JWKS_URL));
  return jwks;
}

// mongodbAdapter stores Better Auth ids as plain strings (random 32-char
// ids are not valid ObjectIds, so `_id` stays a string).
const USER_COLLECTION = "user";

async function authenticate(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : null;
  if (!token) {
    throw new ApiError(401, "Authentication required.");
  }

  let payload;
  try {
    ({ payload } = await jwtVerify(token, getJwks(), {
      issuer: AUTH_ISSUER,
      audience: AUTH_AUDIENCE,
    }));
  } catch {
    // Signature, expiration, issuer and audience failures all land here.
    throw new ApiError(401, "Invalid or expired authentication token.");
  }

  const userId = payload.sub;
  if (!userId || typeof userId !== "string") {
    throw new ApiError(401, "Invalid token payload.");
  }

  const user = await getDb().collection(USER_COLLECTION).findOne({ _id: userId });
  if (!user) {
    throw new ApiError(401, "Account no longer exists.");
  }
  if (user.isBlocked) {
    throw new ApiError(403, "This account has been blocked.");
  }

  return {
    userId: user._id,
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      image: user.image ?? null,
      role: user.role || "customer",
      isBlocked: Boolean(user.isBlocked),
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
    },
  };
}

// Shared plumbing: authenticate once per request, then enforce a role.
// Role is read from `req.auth` (database-backed), never from the body.
function guard(requiredRole) {
  return async function roleGuard(req, res, next) {
    try {
      if (!req.auth) req.auth = await authenticate(req);
      if (req.auth.user.role !== requiredRole) {
        throw new ApiError(
          403,
          `This endpoint requires the ${requiredRole} role.`
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Require a valid, unblocked account (any role). Sets `req.auth`. */
export async function verifyToken(req, res, next) {
  try {
    req.auth = await authenticate(req);
    next();
  } catch (err) {
    next(err);
  }
}

/** Require the admin role (exact match). */
export const verifyAdmin = guard("admin");

/** Require the vendor role (exact match). */
export const verifyVendor = guard("vendor");

/** Require the customer role (exact match). */
export const verifyCustomer = guard("customer");
