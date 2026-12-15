import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { ApiError, sendSuccess, asyncHandler } from "../utils/apiResponse.js";
import {
  MENU_COLLECTION,
  VISIBLE_MENU_FILTER,
  approvalFields,
  isMenuStatus,
  activeItemLimit,
  describeActiveItemLimit,
  effectivePlan,
} from "../utils/menu.js";
import { MAX_IMAGE_BYTES } from "../config/env.js";
import { uploadToImgBB } from "../services/imgbb.js";
import { firstUploadedFile, sniffImageMimeType } from "../middleware/upload.js";
import { userIdFilter } from "../middleware/auth.js";

// ---------------------------------------------------------------------------
// Menu endpoints.
//
//   PUBLIC
//     GET    /api/v1/menu               list: search/filter/sort/paginate
//     GET    /api/v1/menu/:id           detail (optionalAuth adds private data)
//
//   VENDOR (verifyVendor) — creates and lists only THEIR OWN items
//     POST   /api/v1/menu               create → always starts `pending`
//     GET    /api/v1/menu/vendor/me     own items + plan/limit info
//
//   VENDOR OR ADMIN (verifyVendorOrAdmin) + per-resource ownership
//     PATCH  /api/v1/menu/:id               update own item
//     PATCH  /api/v1/menu/:id/availability  switch isActive on/off
//     POST   /api/v1/menu/:id/images        ImgBB image upload
//     DELETE /api/v1/menu/:id               delete own item
//
//   ADMIN (verifyAdmin)
//     PATCH  /api/v1/menu/:id/approval      approve / reject / re-review
//
// Rules enforced here (never in the frontend):
//   • every list/detail response is filtered by VISIBLE_MENU_FILTER, so a
//     pending or rejected item can never surface publicly — the filter is
//     part of the base query, not a client-overridable flag;
//   • role comes from middleware (database-backed), identity from the JWT;
//   • ownership is checked against the document's vendor.id;
//   • free vendors may not INCREASE their active item count past 3.
// ---------------------------------------------------------------------------

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 100;
const MAX_PAGE = 10000;
const MAX_PRICE = 100000;
const MAX_IMAGES_PER_ITEM = 10;
const SORTABLE_FIELDS = ["name", "price", "createdAt", "prepTimeMinutes"];

// Legacy `sort` values (kept for existing clients) mapped to sortBy/sortOrder.
const LEGACY_SORTS = {
  "price-asc": { sortBy: "price", sortOrder: "asc" },
  "price-desc": { sortBy: "price", sortOrder: "desc" },
  default: { sortBy: "name", sortOrder: "asc" },
};

// Fields a client may never set: identity, ownership and approval state are
// assigned by the server. Sending them is a validation error, not a silent
// ignore, so an escalation attempt is visible instead of quietly dropped.
const SERVER_ASSIGNED_FIELDS = {
  vendor: "vendor is taken from your verified account, not the request body.",
  vendorId: "vendorId is taken from your verified account, not the request body.",
  status: "status is assigned by the server (new items start as pending).",
  isApproved: "isApproved is changed through PATCH /api/v1/menu/:id/approval.",
  isActive: "isActive is changed through PATCH /api/v1/menu/:id/availability.",
  createdAt: "createdAt is set by the server.",
  updatedAt: "updatedAt is set by the server.",
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// Escape user input before it goes into a RegExp so searches like "c++"
// or "(1" match literally instead of throwing or over-matching.
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstQueryValue(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

function cleanQueryValue(value) {
  const raw = firstQueryValue(value);
  if (typeof raw !== "string") return "";
  return raw.trim();
}

function queryError(message, field) {
  return new ApiError(400, message, { [field]: [message] });
}

/** Integer query param: absent → fallback, malformed/out of range → 400. */
function readIntegerParam(value, field, { min, max, fallback }) {
  const raw = firstQueryValue(value);
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw queryError(`${field} must be an integer.`, field);
  }
  if (parsed < min) {
    throw queryError(`${field} must be at least ${min}.`, field);
  }
  if (max !== undefined && parsed > max) {
    // `limit` is clamped (a client asking for 500 just gets 100), never an error.
    if (field === "limit") return max;
    throw queryError(`${field} must be at most ${max}.`, field);
  }
  return parsed;
}

/** Numeric query param: absent/empty → null, malformed → 400. */
function readNumberParam(value, field, { min, max }) {
  const raw = firstQueryValue(value);
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw queryError(`${field} must be a number.`, field);
  }
  if (parsed < min) {
    throw queryError(`${field} must be at least ${min}.`, field);
  }
  if (max !== undefined && parsed > max) {
    throw queryError(`${field} must be at most ${max}.`, field);
  }
  return parsed;
}

/** Approval status of a document, tolerant of pre-`status` fixtures. */
function statusOf(doc) {
  return isMenuStatus(doc.status) ? doc.status : doc.isApproved ? "approved" : "pending";
}

function buildSort(sortBy, sortOrder) {
  const dir = sortOrder === "desc" ? -1 : 1;
  // Deterministic tie-breaker keeps pagination stable across pages.
  if (sortBy === "name") return { name: dir, price: 1 };
  if (sortBy === "price") return { price: dir, name: 1 };
  if (sortBy === "createdAt") return { createdAt: dir, name: 1 };
  return { prepTimeMinutes: dir, name: 1 };
}

/** Shape a menu document for PUBLIC list responses (public fields only). */
function toListItem(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    category: doc.category,
    price: doc.price,
    location: doc.location,
    shortDescription: doc.shortDescription,
    image: Array.isArray(doc.images) && doc.images.length > 0 ? doc.images[0] : null,
    images: Array.isArray(doc.images) ? doc.images : [],
    vendorName: doc.vendor?.name ?? null,
    prepTimeMinutes: doc.prepTimeMinutes ?? null,
    featured: Boolean(doc.featured),
  };
}

/** Shape a menu document for its OWNER/manager (all operational fields). */
function toVendorItem(doc) {
  const images = Array.isArray(doc.images) ? doc.images : [];
  return {
    id: String(doc._id),
    name: doc.name,
    category: doc.category,
    price: doc.price,
    location: doc.location,
    shortDescription: doc.shortDescription ?? "",
    description: doc.description ?? "",
    ingredients: Array.isArray(doc.ingredients) ? doc.ingredients : [],
    allergens: Array.isArray(doc.allergens) ? doc.allergens : [],
    images,
    image: images.length > 0 ? images[0] : null,
    vendorId: doc.vendor?.id ?? null,
    vendorName: doc.vendor?.name ?? null,
    prepTimeMinutes: doc.prepTimeMinutes ?? null,
    featured: Boolean(doc.featured),
    status: statusOf(doc),
    isActive: Boolean(doc.isActive),
    isApproved: Boolean(doc.isApproved),
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}

// ---------------------------------------------------------------------------
// Body validation — every field is checked server-side and ALL problems are
// reported at once in the `errors` map of the error envelope.
// ---------------------------------------------------------------------------
function requireObject(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Request body must be a JSON object.");
  }
  return body;
}

function collectMenuFields(body, { partial, role }) {
  const errors = {};
  const fields = {};
  const required = !partial; // create mode requires the core fields

  const text = (key, { min = 1, max = 120, isRequired = required } = {}) => {
    const present = body[key] !== undefined && body[key] !== null;
    if (!present) {
      if (isRequired) errors[key] = [`${key} is required.`];
      return;
    }
    if (typeof body[key] !== "string") {
      errors[key] = [`${key} must be a string.`];
      return;
    }
    const value = body[key].trim();
    if (value.length < min || value.length > max) {
      errors[key] = [`${key} must be between ${min} and ${max} characters.`];
      return;
    }
    fields[key] = value;
  };

  const number = (key, { min, max, isRequired = required }) => {
    const present = body[key] !== undefined && body[key] !== null;
    if (!present) {
      if (isRequired) errors[key] = [`${key} is required.`];
      return;
    }
    if (typeof body[key] !== "number" || !Number.isFinite(body[key])) {
      errors[key] = [`${key} must be a number.`];
      return;
    }
    if (body[key] < min || body[key] > max) {
      errors[key] = [`${key} must be between ${min} and ${max}.`];
      return;
    }
    fields[key] = body[key];
  };

  const integer = (key, { min, max, isRequired = false }) => {
    const present = body[key] !== undefined && body[key] !== null;
    if (!present) {
      if (isRequired) errors[key] = [`${key} is required.`];
      return;
    }
    if (!Number.isInteger(body[key]) || body[key] < min || body[key] > max) {
      errors[key] = [`${key} must be an integer between ${min} and ${max}.`];
      return;
    }
    fields[key] = body[key];
  };

  const stringList = (key, { maxItems, maxLen }) => {
    if (body[key] === undefined || body[key] === null) return;
    const value = body[key];
    if (!Array.isArray(value)) {
      errors[key] = [`${key} must be an array of strings.`];
      return;
    }
    if (value.length > maxItems) {
      errors[key] = [`${key} accepts at most ${maxItems} entries.`];
      return;
    }
    const cleaned = [];
    for (const entry of value) {
      if (typeof entry !== "string" || entry.trim().length < 1 || entry.trim().length > maxLen) {
        errors[key] = [`Every ${key} entry must be a string of 1–${maxLen} characters.`];
        return;
      }
      cleaned.push(entry.trim());
    }
    fields[key] = cleaned;
  };

  text("name", { min: 3, max: 120 });
  text("category", { min: 1, max: 60 });
  text("location", { min: 1, max: 80 });
  text("shortDescription", { min: 1, max: 200, isRequired: false });
  text("description", { min: 1, max: 3000, isRequired: false });
  number("price", { min: 1, max: MAX_PRICE });
  integer("prepTimeMinutes", { min: 1, max: 240 });
  stringList("ingredients", { maxItems: 40, maxLen: 120 });
  stringList("allergens", { maxItems: 20, maxLen: 60 });

  if (body.images !== undefined && body.images !== null) {
    if (!Array.isArray(body.images)) {
      errors.images = ["images must be an array of https image URLs."];
    } else if (body.images.length > MAX_IMAGES_PER_ITEM) {
      errors.images = [`An item can have at most ${MAX_IMAGES_PER_ITEM} images.`];
    } else {
      const urls = [];
      let bad = null;
      for (const entry of body.images) {
        if (typeof entry !== "string" || entry.length > 2048) {
          bad = "every image must be a URL string of at most 2048 characters.";
          break;
        }
        let parsed;
        try {
          parsed = new URL(entry);
        } catch {
          bad = `invalid image URL: ${String(entry).slice(0, 80)}`;
          break;
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          bad = "image URLs must use http or https.";
          break;
        }
        urls.push(entry);
      }
      if (bad) errors.images = [bad];
      else fields.images = urls;
    }
  }

  // The featured flag is an admin curation decision — vendors cannot grant
  // it to themselves by sending it in the body.
  if (body.featured !== undefined && body.featured !== null) {
    if (role !== "admin") {
      errors.featured = ["Only an admin can change the featured flag."];
    } else if (typeof body.featured !== "boolean") {
      errors.featured = ["featured must be true or false."];
    } else {
      fields.featured = body.featured;
    }
  }

  return { errors, fields };
}

function assertNoServerAssignedFields(body) {
  const violations = {};
  for (const [key, explanation] of Object.entries(SERVER_ASSIGNED_FIELDS)) {
    if (body[key] !== undefined) violations[key] = [explanation];
  }
  if (Object.keys(violations).length > 0) {
    throw new ApiError(400, "These fields are managed by the server.", violations);
  }
}

function throwValidation(errors) {
  throw new ApiError(400, "Invalid menu item data.", errors);
}

// ---------------------------------------------------------------------------
// Shared lookups
// ---------------------------------------------------------------------------

/** Subscription plan of the vendor who OWNS an item (never the caller's). */
async function ownerPlan(vendorId) {
  if (!vendorId) return "free";
  const user = await getDb()
    .collection("user")
    .findOne(userIdFilter(String(vendorId)), {
      projection: { subscriptionPlan: 1, subscriptionExpiresAt: 1 },
    });
  return effectivePlan(user);
}

/** How many ACTIVE items a vendor currently has (optionally excluding one). */
async function countActiveItems(vendorId, excludeId = null) {
  const filter = { "vendor.id": String(vendorId), isActive: true };
  if (excludeId) filter._id = { $ne: excludeId };
  return getDb().collection(MENU_COLLECTION).countDocuments(filter);
}

/**
 * Free plan vendors may not INCREASE their active item count past the cap.
 * Items that are already active stay live (a plan change never silently
 * hides a public menu) — the check only fires on create / switch-on.
 */
async function assertCanActivateAnother(vendorId, plan, excludeId = null) {
  const limit = activeItemLimit(plan);
  if (limit === Infinity) return;
  const active = await countActiveItems(vendorId, excludeId);
  if (active >= limit) {
    throw new ApiError(
      403,
      `The ${plan} plan allows ${describeActiveItemLimit(plan)}. ` +
        "Turn an existing item off or upgrade to premium to add more.",
      { plan: [`Free plan limit: ${limit} active menu items.`] }
    );
  }
}

/**
 * Load an item for a management operation and enforce ownership.
 * Order of checks: valid id → exists (404) → owner-or-admin (403), so a
 * customer or a rival vendor learns nothing about ids they do not own
 * beyond "not found" vs "forbidden" for ids that do exist.
 */
async function loadManagedItem(rawId, auth) {
  const id = firstQueryValue(rawId);
  if (!id || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) {
    throw new ApiError(404, "Menu item not found.");
  }
  const doc = await getDb()
    .collection(MENU_COLLECTION)
    .findOne({ _id: new ObjectId(id) });
  if (!doc) throw new ApiError(404, "Menu item not found.");

  const isOwner = String(doc.vendor?.id ?? "") === auth.userId;
  if (!isOwner && auth.user.role !== "admin") {
    throw new ApiError(403, "You can only manage your own menu items.");
  }
  return doc;
}

function deriveShortDescription(description) {
  if (!description) return "";
  return description.length <= 160 ? description : description.slice(0, 160).trimEnd();
}

// ===========================================================================
// PUBLIC — list with search / filter / sort / pagination
//   GET /api/v1/menu?search=&category=&location=&minPrice=&maxPrice=
//                  &sortBy=&sortOrder=&sort=&featured=&page=&limit=
// ===========================================================================
export const listMenu = asyncHandler(async (req, res) => {
  const search = cleanQueryValue(req.query.search);
  const category = cleanQueryValue(req.query.category);
  const location = cleanQueryValue(req.query.location);
  const featuredOnly = firstQueryValue(req.query.featured) === "true";

  const minPrice = readNumberParam(req.query.minPrice, "minPrice", { min: 0, max: MAX_PRICE });
  const maxPrice = readNumberParam(req.query.maxPrice, "maxPrice", { min: 0, max: MAX_PRICE });
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw queryError("minPrice cannot be greater than maxPrice.", "minPrice");
  }

  const page = readIntegerParam(req.query.page, "page", {
    min: 1,
    max: MAX_PAGE,
    fallback: 1,
  });
  const limit = readIntegerParam(req.query.limit, "limit", {
    min: 1,
    max: MAX_LIST_LIMIT,
    fallback: DEFAULT_LIST_LIMIT,
  });

  // Sort: legacy `sort=` is still accepted, `sortBy`/`sortOrder` win when
  // both are present. Everything is validated against a whitelist.
  const legacySort = cleanQueryValue(req.query.sort);
  const sortByRaw = cleanQueryValue(req.query.sortBy).toLowerCase();
  const sortOrderRaw = cleanQueryValue(req.query.sortOrder).toLowerCase();

  let sortBy = "name";
  let sortOrder = "asc";

  if (legacySort) {
    const mapped = LEGACY_SORTS[legacySort];
    if (!mapped) {
      throw queryError(
        `sort must be one of: ${Object.keys(LEGACY_SORTS).join(", ")}.`,
        "sort"
      );
    }
    sortBy = mapped.sortBy;
    sortOrder = mapped.sortOrder;
  }
  if (sortByRaw) {
    if (!SORTABLE_FIELDS.includes(sortByRaw)) {
      throw queryError(`sortBy must be one of: ${SORTABLE_FIELDS.join(", ")}.`, "sortBy");
    }
    sortBy = sortByRaw;
  }
  if (sortOrderRaw) {
    if (sortOrderRaw !== "asc" && sortOrderRaw !== "desc") {
      throw queryError("sortOrder must be either asc or desc.", "sortOrder");
    }
    sortOrder = sortOrderRaw;
  }

  const filter = { ...VISIBLE_MENU_FILTER };
  if (search) {
    filter.name = { $regex: escapeRegex(search), $options: "i" };
  }
  if (category) filter.category = category;
  if (location) filter.location = location;
  if (featuredOnly) filter.featured = true;
  if (minPrice !== null || maxPrice !== null) {
    filter.price = {};
    if (minPrice !== null) filter.price.$gte = minPrice;
    if (maxPrice !== null) filter.price.$lte = maxPrice;
  }

  const sortSpec = buildSort(sortBy, sortOrder);
  const skip = (page - 1) * limit;

  const db = getDb();
  const collection = db.collection(MENU_COLLECTION);

  // Facets are computed over ALL visible items (not just the page) so the
  // category/location filters stay complete regardless of the current query.
  const [docs, total, categories, locations] = await Promise.all([
    collection.find(filter).sort(sortSpec).skip(skip).limit(limit).toArray(),
    collection.countDocuments(filter),
    collection.distinct("category", VISIBLE_MENU_FILTER),
    collection.distinct("location", VISIBLE_MENU_FILTER),
  ]);

  // `sort` keeps its legacy value so existing clients keep working;
  // `sortBy`/`sortOrder` describe the actual ordering.
  const legacySortKey =
    sortBy === "price" ? (sortOrder === "asc" ? "price-asc" : "price-desc") : "default";

  sendSuccess(res, {
    items: docs.map(toListItem),
    categories: [...categories].sort(),
    locations: [...locations].sort(),
    meta: {
      total,
      count: docs.length,
      limit,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      sort: legacySortKey,
      sortBy,
      sortOrder,
      search,
      category,
      location,
      minPrice,
      maxPrice,
      featured: featuredOnly,
    },
  });
});

// ===========================================================================
// PUBLIC — item detail.
// Guests and customers only ever see APPROVED + ACTIVE items (404 otherwise).
// The owning vendor and admins additionally see their own non-public items
// (pending / rejected / switched off) with a `management` block, because a
// vendor has to be able to look at the item they just submitted.
// ===========================================================================
export const getMenuDetail = asyncHandler(async (req, res) => {
  const id = firstQueryValue(req.params.id);
  if (!id || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) {
    throw new ApiError(404, "Menu item not found.");
  }

  const collection = getDb().collection(MENU_COLLECTION);
  const auth = req.auth; // set by optionalAuth (null for guests)

  let doc = await collection.findOne({
    _id: new ObjectId(id),
    ...VISIBLE_MENU_FILTER,
  });
  const isPublic = Boolean(doc);

  if (!doc && auth) {
    // Not public: only the owner or an admin may load it. Everyone else
    // keeps the same 404 a guest gets — no existence leak.
    const raw = await collection.findOne({ _id: new ObjectId(id) });
    const owner = raw && String(raw.vendor?.id ?? "") === auth.userId;
    if (raw && (owner || auth.user.role === "admin")) doc = raw;
  }
  if (!doc) throw new ApiError(404, "Menu item not found.");

  const canManage =
    Boolean(auth) &&
    (auth.user.role === "admin" || String(doc.vendor?.id ?? "") === auth.userId);

  const item = {
    id: String(doc._id),
    name: doc.name,
    category: doc.category,
    price: doc.price,
    location: doc.location,
    shortDescription: doc.shortDescription,
    images: Array.isArray(doc.images) ? doc.images : [],
    vendorName: doc.vendor?.name ?? null,
    prepTimeMinutes: doc.prepTimeMinutes ?? null,
    featured: Boolean(doc.featured),
    details: null,
    // Management view: present only for the owner/admin, never public.
    management: canManage
      ? {
          status: statusOf(doc),
          isActive: Boolean(doc.isActive),
          isApproved: Boolean(doc.isApproved),
        }
      : null,
    access: {
      authenticated: Boolean(auth),
      canOrder: false,
      reason: "GUEST",
    },
  };

  if (auth) {
    item.details = {
      description: doc.description,
      ingredients: Array.isArray(doc.ingredients) ? doc.ingredients : [],
      allergens: Array.isArray(doc.allergens) ? doc.allergens : [],
      vendor: {
        id: doc.vendor?.id ?? null,
        name: doc.vendor?.name ?? null,
        email: doc.vendor?.email ?? null,
        phone: doc.vendor?.phone ?? null,
        since: doc.vendor?.since ?? null,
      },
    };

    // Ordering rules (enforced again server-side on POST /api/v1/orders):
    //   admins  → never place customer orders
    //   vendors → never their OWN items (other vendors' items are allowed)
    //   customers → always allowed
    if (auth.user.role === "admin") {
      item.access.reason = "ADMIN";
    } else if (
      auth.user.role === "vendor" &&
      String(doc.vendor?.id ?? "") === auth.userId
    ) {
      item.access.reason = "OWN_ITEM";
    } else {
      item.access.canOrder = true;
      item.access.reason = null;
    }
  }

  // Nothing that is not publicly visible may ever be ordered.
  if (!isPublic) item.access.canOrder = false;

  sendSuccess(res, { item });
});

// ===========================================================================
// VENDOR — create a menu item (always starts `pending` + `active`)
//   POST /api/v1/menu   (verifyVendor)
// ===========================================================================
export const createMenu = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const body = requireObject(req.body);

  assertNoServerAssignedFields(body);
  const { errors, fields } = collectMenuFields(body, { partial: false, role: auth.user.role });
  if (Object.keys(errors).length > 0) throwValidation(errors);

  const plan = await ownerPlan(auth.userId);
  await assertCanActivateAnother(auth.userId, plan);

  const now = new Date();
  const doc = {
    name: fields.name,
    category: fields.category,
    price: fields.price,
    location: fields.location,
    shortDescription:
      fields.shortDescription ?? deriveShortDescription(fields.description),
    description: fields.description ?? "",
    ingredients: fields.ingredients ?? [],
    allergens: fields.allergens ?? [],
    prepTimeMinutes: fields.prepTimeMinutes ?? null,
    images: fields.images ?? [],
    // Vendors cannot self-feature (collectMenuFields already rejects the
    // attempt), so a created item always starts unfeatured.
    featured: false,
    // Ownership always comes from the verified JWT — never from the body.
    vendor: {
      id: auth.userId,
      name: auth.user.name ?? null,
      email: auth.user.email ?? null,
    },
    // Business rule: new items are pending until an admin approves them.
    ...approvalFields("pending"),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  const result = await getDb()
    .collection(MENU_COLLECTION)
    .insertOne(doc);

  sendSuccess(
    res,
    { item: toVendorItem({ ...doc, _id: result.insertedId }) },
    { status: 201, message: "Menu item created and submitted for approval." }
  );
});

// ===========================================================================
// VENDOR — own items + plan usage
//   GET /api/v1/menu/vendor/me?status=pending|approved|rejected
// ===========================================================================
export const listVendorMenu = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const statusFilter = cleanQueryValue(req.query.status);
  if (statusFilter && !isMenuStatus(statusFilter)) {
    throw queryError(
      `status must be one of: ${["pending", "approved", "rejected"].join(", ")}.`,
      "status"
    );
  }

  const docs = await getDb()
    .collection(MENU_COLLECTION)
    .find({ "vendor.id": auth.userId })
    .sort({ updatedAt: -1, name: 1 })
    .toArray();

  const counts = {
    total: docs.length,
    active: 0,
    inactive: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
  };
  for (const doc of docs) {
    counts[statusOf(doc)] += 1;
    if (doc.isActive) counts.active += 1;
    else counts.inactive += 1;
  }

  const plan = auth.user.subscriptionPlan;
  const limit = activeItemLimit(plan);
  const items = (statusFilter ? docs.filter((d) => statusOf(d) === statusFilter) : docs).map(
    toVendorItem
  );

  sendSuccess(res, {
    items,
    meta: {
      ...counts,
      filteredStatus: statusFilter || null,
      plan,
      activeLimit: limit === Infinity ? null : limit,
      activeCount: counts.active,
      // What a create call would do right now (the endpoint re-checks it).
      canCreate: counts.active < limit,
    },
  });
});

// ===========================================================================
// VENDOR OR ADMIN — update an item they are allowed to manage
//   PATCH /api/v1/menu/:id
// ===========================================================================
export const updateMenu = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const doc = await loadManagedItem(req.params.id, auth);
  const body = requireObject(req.body);

  assertNoServerAssignedFields(body);
  const { errors, fields } = collectMenuFields(body, { partial: true, role: auth.user.role });
  if (Object.keys(errors).length > 0) throwValidation(errors);
  if (Object.keys(fields).length === 0) {
    throw new ApiError(400, "Provide at least one field to update.", {
      body: ["No updatable field was found in the request body."],
    });
  }

  await getDb()
    .collection(MENU_COLLECTION)
    .updateOne({ _id: doc._id }, { $set: { ...fields, updatedAt: new Date() } });

  const updated = await getDb()
    .collection(MENU_COLLECTION)
    .findOne({ _id: doc._id });

  sendSuccess(res, { item: toVendorItem(updated) }, { message: "Menu item updated." });
});

// ===========================================================================
// VENDOR OR ADMIN — switch an item on/off
//   PATCH /api/v1/menu/:id/availability   { isActive: true|false }
// Switching ON counts against the owner's free-plan cap; switching OFF is
// always allowed (it can only reduce the active count).
// ===========================================================================
export const updateAvailability = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const doc = await loadManagedItem(req.params.id, auth);
  const body = requireObject(req.body);

  if (typeof body.isActive !== "boolean") {
    throw new ApiError(400, "isActive must be true or false.", {
      isActive: ["isActive must be a boolean."],
    });
  }

  if (body.isActive !== Boolean(doc.isActive)) {
    if (body.isActive) {
      // The cap belongs to the ITEM'S owner (an admin may be moderating).
      const plan = await ownerPlan(doc.vendor?.id);
      await assertCanActivateAnother(doc.vendor?.id, plan, doc._id);
    }
    await getDb()
      .collection(MENU_COLLECTION)
      .updateOne(
        { _id: doc._id },
        { $set: { isActive: body.isActive, updatedAt: new Date() } }
      );
  }

  const updated = await getDb()
    .collection(MENU_COLLECTION)
    .findOne({ _id: doc._id });

  sendSuccess(
    res,
    { item: toVendorItem(updated) },
    { message: body.isActive ? "Item is now available." : "Item is now unavailable." }
  );
});

// ===========================================================================
// ADMIN — approval workflow
//   PATCH /api/v1/menu/:id/approval   { status: pending|approved|rejected }
// Only APPROVED items ever become public (and only when they are also
// active), so a rejected item can never be ordered or listed.
// ===========================================================================
export const updateApproval = asyncHandler(async (req, res) => {
  const id = firstQueryValue(req.params.id);
  if (!id || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) {
    throw new ApiError(404, "Menu item not found.");
  }
  const body = requireObject(req.body);

  const status = body.status;
  if (typeof status !== "string" || !isMenuStatus(status)) {
    throw new ApiError(400, "status must be one of: pending, approved, rejected.", {
      status: ["status must be one of: pending, approved, rejected."],
    });
  }

  const collection = getDb().collection(MENU_COLLECTION);
  const existing = await collection.findOne({ _id: new ObjectId(id) });
  if (!existing) throw new ApiError(404, "Menu item not found.");

  await collection.updateOne(
    { _id: existing._id },
    { $set: { ...approvalFields(status), updatedAt: new Date() } }
  );
  const updated = await collection.findOne({ _id: existing._id });

  const message =
    status === "approved"
      ? "Menu item approved."
      : status === "rejected"
        ? "Menu item rejected."
        : "Menu item returned to pending review.";

  sendSuccess(res, { item: toVendorItem(updated) }, { message });
});

// ===========================================================================
// VENDOR OR ADMIN — delete an item
//   DELETE /api/v1/menu/:id
// Orders keep their own snapshot of the item, so deleting never rewrites
// order history.
// ===========================================================================
export const deleteMenu = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const doc = await loadManagedItem(req.params.id, auth);

  await getDb().collection(MENU_COLLECTION).deleteOne({ _id: doc._id });

  sendSuccess(
    res,
    { id: String(doc._id), deleted: true },
    { message: "Menu item deleted." }
  );
});

// ===========================================================================
// VENDOR OR ADMIN — image upload
//   POST /api/v1/menu/:id/images   multipart/form-data, field "image"
// Validates auth → ownership → file type/size → magic bytes, then forwards
// the bytes to ImgBB (key stays on the server) and stores the returned URL
// in the item's `images` array in MongoDB.
// ===========================================================================
export const addMenuImage = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const doc = await loadManagedItem(req.params.id, auth);

  const file = firstUploadedFile(req);
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new ApiError(400, 'Attach one non-empty image in the "image" field.', {
      image: ["image file is required."],
    });
  }
  if (file.buffer.length > MAX_IMAGE_BYTES) {
    const mb = Math.round(MAX_IMAGE_BYTES / (1024 * 1024));
    throw new ApiError(400, `Image must be ${mb} MB or smaller.`, {
      image: [`image must be ${mb} MB or smaller.`],
    });
  }

  // Content-Type alone is attacker-controlled — trust the leading bytes.
  const sniffed = sniffImageMimeType(file.buffer);
  if (!sniffed) {
    throw new ApiError(400, "The uploaded file is not a valid image.", {
      image: ["file content is not a recognizable image (jpeg, png, webp or gif)."],
    });
  }
  if (sniffed !== file.mimetype) {
    throw new ApiError(
      400,
      `Content type "${file.mimetype}" does not match the file contents ("${sniffed}").`,
      { image: [`declared type ${file.mimetype} but file is ${sniffed}.`] }
    );
  }

  const images = Array.isArray(doc.images) ? [...doc.images] : [];
  if (images.length >= MAX_IMAGES_PER_ITEM) {
    throw new ApiError(400, `An item can have at most ${MAX_IMAGES_PER_ITEM} images.`, {
      images: [`An item can have at most ${MAX_IMAGES_PER_ITEM} images.`],
    });
  }

  const originalName = String(file.originalname || "image").split(/[\\/]/).pop();
  const filename = originalName.slice(0, 100) || "image";

  const uploaded = await uploadToImgBB({
    buffer: file.buffer,
    filename,
    mimeType: sniffed,
  });

  images.push(uploaded.url);
  await getDb()
    .collection(MENU_COLLECTION)
    .updateOne({ _id: doc._id }, { $set: { images, updatedAt: new Date() } });

  const updated = await getDb()
    .collection(MENU_COLLECTION)
    .findOne({ _id: doc._id });

  sendSuccess(
    res,
    { item: toVendorItem(updated), image: uploaded.url },
    { status: 201, message: "Image uploaded." }
  );
});
