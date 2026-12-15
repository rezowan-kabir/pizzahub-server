import { Router } from "express";
import {
  optionalAuth,
  verifyToken,
  verifyVendor,
  verifyVendorOrAdmin,
  verifyAdmin,
} from "../middleware/auth.js";
import { uploadMenuImage } from "../middleware/upload.js";
import {
  listMenu,
  getMenuDetail,
  createMenu,
  listVendorMenu,
  updateMenu,
  updateAvailability,
  updateApproval,
  deleteMenu,
  addMenuImage,
} from "../controllers/menu.controller.js";

// ---------------------------------------------------------------------------
// Menu endpoints.
//
//   PUBLIC (no auth / optional auth)
//     GET    /api/v1/menu                 list: search, filter, sort, paginate
//     GET    /api/v1/menu/:id             detail (optionalAuth adds private data)
//
//   VENDOR
//     POST   /api/v1/menu                 create (starts `pending`)
//     GET    /api/v1/menu/vendor/me       own items + plan usage
//
//   VENDOR OR ADMIN (+ ownership checked in the controller)
//     PATCH  /api/v1/menu/:id                 update
//     PATCH  /api/v1/menu/:id/availability    isActive on/off
//     POST   /api/v1/menu/:id/images          ImgBB image upload
//     DELETE /api/v1/menu/:id                 delete
//
//   ADMIN
//     PATCH  /api/v1/menu/:id/approval        approve / reject
//
// Route order matters: `/vendor/me` is registered BEFORE `/:id`, otherwise
// "vendor" would be parsed as an item id.
// ---------------------------------------------------------------------------
const router = Router();

// --- public catalog -------------------------------------------------------
router.get("/", listMenu);
router.get("/vendor/me", verifyVendor, listVendorMenu);
router.get("/:id", optionalAuth, getMenuDetail);

// --- vendor management ----------------------------------------------------
router.post("/", verifyVendor, createMenu);
router.patch("/:id", verifyVendorOrAdmin, updateMenu);
router.patch("/:id/availability", verifyVendorOrAdmin, updateAvailability);
router.delete("/:id", verifyVendorOrAdmin, deleteMenu);

// Multipart image upload: auth first (never parse a file from an
// unauthenticated request), then the body parser, then the controller.
router.post(
  "/:id/images",
  verifyVendorOrAdmin,
  uploadMenuImage,
  addMenuImage
);

// --- admin moderation -----------------------------------------------------
router.patch("/:id/approval", verifyAdmin, updateApproval);

export default router;
