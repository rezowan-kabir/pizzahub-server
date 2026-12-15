import { Router } from "express";
import { verifyVendor } from "../middleware/auth.js";
import {
  getSubscription,
  listPayments,
  upgradePlan,
} from "../controllers/subscription.controller.js";

// ---------------------------------------------------------------------------
// Vendor subscription endpoints (all vendor-only — a plan only ever changes
// the caller's OWN account, and identity always comes from the verified JWT).
//
//   GET  /api/v1/subscription/me        current plan, usage, plan catalog
//   GET  /api/v1/subscription/payments  payment history (caller is the payer)
//   POST /api/v1/subscription/upgrade   activate Premium (simulated payment)
// ---------------------------------------------------------------------------
const router = Router();

router.get("/me", verifyVendor, getSubscription);
router.get("/payments", verifyVendor, listPayments);
router.post("/upgrade", verifyVendor, upgradePlan);

export default router;
