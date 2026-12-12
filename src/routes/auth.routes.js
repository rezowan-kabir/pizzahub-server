import { Router } from "express";
import { asyncHandler, sendSuccess } from "../utils/apiResponse.js";
import {
  verifyToken,
  verifyAdmin,
  verifyVendor,
  verifyCustomer,
} from "../middleware/auth.js";

// ---------------------------------------------------------------------------
// Authentication endpoints. Identity always comes from the verified JWT and
// the database (see middleware/auth.js) — request bodies are ignored.
//
//   GET /api/v1/auth/me        → any signed-in user
//   GET /api/v1/auth/customer  → customer role only
//   GET /api/v1/auth/vendor    → vendor role only
//   GET /api/v1/auth/admin     → admin role only
//
// The role-scoped endpoints double as authorization smoke tests for the
// guards; real feature routes (menu, orders…) mount the same middleware.
// ---------------------------------------------------------------------------
const router = Router();

router.get(
  "/me",
  verifyToken,
  asyncHandler(async (req, res) => {
    sendSuccess(res, { user: req.auth.user });
  })
);

router.get(
  "/customer",
  verifyCustomer,
  asyncHandler(async (req, res) => {
    sendSuccess(res, { user: req.auth.user, scope: "customer" });
  })
);

router.get(
  "/vendor",
  verifyVendor,
  asyncHandler(async (req, res) => {
    sendSuccess(res, { user: req.auth.user, scope: "vendor" });
  })
);

router.get(
  "/admin",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    sendSuccess(res, { user: req.auth.user, scope: "admin" });
  })
);

export default router;
