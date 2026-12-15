import { Router } from "express";
import { getHealth } from "../controllers/health.controller.js";
import authRoutes from "./auth.routes.js";
import menuRoutes from "./menu.routes.js";
import orderRoutes from "./order.routes.js";
import subscriptionRoutes from "./subscription.routes.js";

// Central route registry. Future feature routes (payments…)
// are mounted here so app.js never needs to change.
const router = Router();

router.get("/", getHealth);
router.get("/health", getHealth);

// Authentication & role-guarded identity endpoints.
router.use("/api/v1/auth", authRoutes);

// Public catalog + authenticated ordering.
router.use("/api/v1/menu", menuRoutes);
router.use("/api/v1/orders", orderRoutes);

// Vendor subscription (plan status, upgrade, payment history).
router.use("/api/v1/subscription", subscriptionRoutes);

export default router;
