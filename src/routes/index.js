import { Router } from "express";
import { getHealth } from "../controllers/health.controller.js";
import authRoutes from "./auth.routes.js";

// Central route registry. Future feature routes (menu, orders, payments…)
// are mounted here so app.js never needs to change.
const router = Router();

router.get("/", getHealth);
router.get("/health", getHealth);

// Authentication & role-guarded identity endpoints.
router.use("/api/v1/auth", authRoutes);

export default router;
