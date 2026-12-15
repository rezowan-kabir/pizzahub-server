import { Router } from "express";
import { verifyToken, verifyVendor } from "../middleware/auth.js";
import {
  createOrder,
  listVendorOrders,
  updateOrderStatus,
} from "../controllers/order.controller.js";

// ---------------------------------------------------------------------------
// Order endpoints.
//
//   POST   /api/v1/orders               place an order — any signed-in role
//                                       (role rules live in the controller)
//   GET    /api/v1/orders/vendor/me     the vendor's OWN queue   (vendor)
//   PATCH  /api/v1/orders/:id/status    accept / reject once      (vendor)
//
// The vendor endpoints scope every query by `vendor.id` taken from the
// verified account, so a vendor can only ever see and decide orders placed
// on their own items.
// ---------------------------------------------------------------------------
const router = Router();

router.get("/vendor/me", verifyVendor, listVendorOrders);
router.patch("/:id/status", verifyVendor, updateOrderStatus);
router.post("/", verifyToken, createOrder);

export default router;
