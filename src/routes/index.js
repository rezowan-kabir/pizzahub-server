import { Router } from "express";
import { getHealth } from "../controllers/health.controller.js";

// Central route registry. Future feature routes (menu, orders, payments…)
// are mounted here so app.js never needs to change.
const router = Router();

router.get("/", getHealth);
router.get("/health", getHealth);

export default router;
