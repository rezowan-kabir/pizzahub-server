import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { AUTH_AUDIENCE, AUTH_ISSUER, AUTH_JWKS_URL } from "../config/env.js";
import { getDb } from "../config/db.js";
import { ApiError } from "../utils/apiResponse.js";
import { effectivePlan } from "../utils/menu.js";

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

// mongodbAdapter stores Better Auth ids: 24-hex ids become ObjectIds, while
// other generated ids stay plain strings. Match either shape.
const USER_COLLECTION = "user";

export function userIdFilter(userId) {
  if (ObjectId.isValid(userId) && String(new ObjectId(userId)) === userId) {
    return { _id: new ObjectId(userId) };
  }
  return { _id: userId };
}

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

  const user = await getDb()
    .collection(USER_COLLECTION)
    .findOne(userIdFilter(userId));
  if (!user) {
    throw new ApiError(401, "Account no longer exists.");
  }
  if (user.isBlocked) {
    throw new ApiError(403, "This account has been blocked.");
  }

  const id = String(user._id);
  return {
    userId: id,
    user: {
      id,
      email: user.email,
      name: user.name,
      image: user.image ?? null,
      role: user.role || "customer",
      isBlocked: Boolean(user.isBlocked),
      // Resolved plan (premium only while its expiry is in the future) so
      // every downstream guard sees the SAME answer as the database.
      subscriptionPlan: effectivePlan(user),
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

/**
 * Require the caller to hold ONE of several roles (exact match).
 * Used by endpoints that serve more than one privileged role — e.g. menu
 * item management is open to the owning vendor AND to an admin moderator,
 * while ownership is still checked per resource inside the controller.
 */
function guardAny(roles) {
  return async function anyRoleGuard(req, res, next) {
    try {
      if (!req.auth) req.auth = await authenticate(req);
      if (!roles.includes(req.auth.user.role)) {
        throw new ApiError(
          403,
          `This endpoint requires the ${roles.join(" or ")} role.`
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

/**
 * Require the vendor OR admin role — menu item management endpoints.
 * Ownership (is this MY item?) is still verified per resource in the
 * controller: a vendor may only touch items whose vendor.id matches their
 * own database id, an admin may moderate any item.
 */
export const verifyVendorOrAdmin = guardAny(["vendor", "admin"]);

/**
 * Attach `req.auth` when the request carries a valid, unblocked account,
 * otherwise leave it null. Never rejects — used by endpoints whose core
 * content is public but which add private extras for signed-in users
 * (e.g. menu item detail: full description, ingredients, vendor contact).
 *
 * Invalid/expired/blocked tokens degrade to the guest view instead of
 * erroring, so a stale session can never break public browsing.
 */
export async function optionalAuth(req, res, next) {
  try {
    req.auth = await authenticate(req);
  } catch {
    req.auth = null;
  }
  next();
}
