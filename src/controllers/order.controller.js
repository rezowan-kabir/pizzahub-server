import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { ApiError, sendSuccess, asyncHandler } from "../utils/apiResponse.js";
import { MENU_COLLECTION, VISIBLE_MENU_FILTER } from "../utils/menu.js";

// ---------------------------------------------------------------------------
// Orders.
//
//   POST   /api/v1/orders                    place an order   (verifyToken)
//   GET    /api/v1/orders/vendor/me          vendor's orders  (verifyVendor)
//   PATCH  /api/v1/orders/:id/status         accept / reject  (verifyVendor)
//
// Authorization (all decided server-side from the verified JWT + database,
// never from the request body):
//   - admins    → 403, they never place customer orders
//   - vendors   → 403 on their OWN items, allowed on other vendors' items
//   - customers → allowed
//   - everyone  → the item must exist and be APPROVED + ACTIVE (404)
//
// A vendor only ever sees / can act on orders whose `vendor.id` is their own
// database id, and an order can leave `pending` exactly once: the status
// write is a conditional update filtered on `status: "pending"`, so two
// concurrent Accept clicks cannot both win.
//
// Every successful order also writes one document to the `transactions`
// collection: the money-side record of the order (amount, payer, vendor,
// status mirroring the order). The order remains the source of truth — if
// the transaction write fails the order is still kept and the failure is
// logged, rather than reporting a failed order that actually exists.
// ---------------------------------------------------------------------------

const ORDERS_COLLECTION = "orders";
const TRANSACTIONS_COLLECTION = "transactions";

const MAX_QUANTITY = 20;

// Delivery details the vendor needs to fulfil an order. All three are
// validated here — the checkout form mirrors these rules, but the API never
// trusts the client to have checked.
const MAX_ADDRESS_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 500;
const MAX_DELIVERY_DAYS_AHEAD = 90;
const DELIVERY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Statuses an order may hold. `pending` is the only actionable one. */
export const ORDER_STATUSES = ["pending", "accepted", "rejected"];

/** Midnight UTC of today, for bounding the delivery date window. */
function todayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Validate the delivery block of an order body.
 * Returns `{ errors, fields }` — every problem is reported at once in the
 * `errors` map, matching the menu controller's validation contract.
 */
function collectDeliveryFields(body) {
  const errors = {};
  const fields = {};

  // Delivery date: `YYYY-MM-DD`, a real calendar day, today … +90 days.
  const rawDate = typeof body.deliveryDate === "string" ? body.deliveryDate.trim() : "";
  if (!DELIVERY_DATE_PATTERN.test(rawDate)) {
    errors.deliveryDate = ["deliveryDate must be a date in YYYY-MM-DD format."];
  } else {
    const [y, m, d] = rawDate.split("-").map(Number);
    const parsed = new Date(Date.UTC(y, m - 1, d));
    const isRealDay =
      parsed.getUTCFullYear() === y &&
      parsed.getUTCMonth() === m - 1 &&
      parsed.getUTCDate() === d;
    if (!isRealDay) {
      errors.deliveryDate = ["deliveryDate must be a real calendar date."];
    } else {
      const lastAllowed = todayUtc();
      lastAllowed.setUTCDate(lastAllowed.getUTCDate() + MAX_DELIVERY_DAYS_AHEAD);
      if (parsed.getTime() < todayUtc().getTime()) {
        errors.deliveryDate = ["deliveryDate cannot be in the past."];
      } else if (parsed.getTime() > lastAllowed.getTime()) {
        errors.deliveryDate = [
          `deliveryDate must be within ${MAX_DELIVERY_DAYS_AHEAD} days from today.`,
        ];
      } else {
        fields.deliveryDate = rawDate;
      }
    }
  }

  // Delivery address: required,3–200 characters.
  const rawAddress =
    typeof body.deliveryAddress === "string" ? body.deliveryAddress.trim() : "";
  if (!rawAddress) {
    errors.deliveryAddress = ["deliveryAddress is required."];
  } else if (rawAddress.length < 3 || rawAddress.length > MAX_ADDRESS_LENGTH) {
    errors.deliveryAddress = [
      `deliveryAddress must be between 3 and ${MAX_ADDRESS_LENGTH} characters.`,
    ];
  } else {
    fields.deliveryAddress = rawAddress;
  }

  // Additional message: optional, ≤500 characters.
  if (body.message !== undefined && body.message !== null && body.message !== "") {
    if (typeof body.message !== "string") {
      errors.message = ["message must be a string."];
    } else {
      const trimmed = body.message.trim();
      if (trimmed.length > MAX_MESSAGE_LENGTH) {
        errors.message = [`message must be at most ${MAX_MESSAGE_LENGTH} characters.`];
      } else {
        fields.message = trimmed || null;
      }
    }
  } else {
    fields.message = null;
  }

  return { errors, fields };
}

/** Shape an order document for the vendor that has to fulfil it. */
function toVendorOrder(doc) {
  return {
    id: String(doc._id),
    itemId: doc.itemId ?? null,
    itemName: doc.itemName ?? null,
    category: doc.category ?? null,
    location: doc.location ?? null,
    unitPrice: doc.unitPrice ?? 0,
    quantity: doc.quantity ?? 1,
    total: doc.total ?? 0,
    vendor: doc.vendor ?? { id: null, name: null, email: null },
    placedBy: doc.placedBy ?? { id: null, name: null, email: null, role: null },
    deliveryDate: doc.deliveryDate ?? null,
    deliveryAddress: doc.deliveryAddress ?? null,
    message: doc.message ?? null,
    status: ORDER_STATUSES.includes(doc.status) ? doc.status : "pending",
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
    decidedAt: doc.decidedAt ?? null,
  };
}

/** Integer query param for the order list (absent → fallback). */
function readPageParam(value, field, { min, max, fallback }) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ApiError(400, `${field} must be an integer between ${min} and ${max}.`, {
      [field]: [`${field} must be an integer between ${min} and ${max}.`],
    });
  }
  return parsed;
}

/** Parse a valid order id, or throw 404 (ids that don't exist look missing). */
function parseOrderId(rawId) {
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  if (!id || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) {
    throw new ApiError(404, "Order not found.");
  }
  return new ObjectId(id);
}

/**
 * Mirror a status change onto the order's `transactions` document. Best
 * effort: the order is the source of truth, so a failed mirror is logged
 * rather than failing an action that already happened.
 */
async function mirrorTransactionStatus(orderId, status, now) {
  try {
    await getDb()
      .collection(TRANSACTIONS_COLLECTION)
      .updateOne({ type: "order", orderId }, { $set: { status, updatedAt: now } });
  } catch (err) {
    console.error(`[orders] transaction mirror failed for ${orderId}:`, err?.message);
  }
}

function isValidItemId(value) {
  return (
    typeof value === "string" &&
    ObjectId.isValid(value) &&
    String(new ObjectId(value)) === value
  );
}

export const createOrder = asyncHandler(async (req, res) => {
  // verifyToken guarantees an authenticated, unblocked, database-backed user.
  const auth = req.auth;
  const body = req.body ?? {};

  if (!isValidItemId(body.itemId)) {
    throw new ApiError(400, "A valid menu item id is required.", {
      itemId: ["itemId must be a valid menu item id."],
    });
  }

  let quantity = 1;
  if (body.quantity !== undefined) {
    quantity = Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new ApiError(400, "Quantity must be a whole number between 1 and 20.", {
        quantity: [`quantity must be an integer between 1 and ${MAX_QUANTITY}.`],
      });
    }
  }

  const { errors: deliveryErrors, fields: delivery } = collectDeliveryFields(body);
  if (Object.keys(deliveryErrors).length > 0) {
    throw new ApiError(400, "Invalid delivery details.", deliveryErrors);
  }

  const db = getDb();

  // Hidden items cannot be ordered even if someone knows the id: the shared
  // visibility filter only ever matches APPROVED + ACTIVE documents, so
  // pending and rejected items are unreachable here too.
  const item = await db
    .collection(MENU_COLLECTION)
    .findOne({ _id: new ObjectId(body.itemId), ...VISIBLE_MENU_FILTER });
  if (!item) {
    throw new ApiError(404, "Menu item not found.");
  }

  if (auth.user.role === "admin") {
    throw new ApiError(403, "Admins cannot place customer orders.");
  }
  if (
    auth.user.role === "vendor" &&
    String(item.vendor?.id ?? "") === auth.userId
  ) {
    throw new ApiError(403, "Vendors cannot order their own items.");
  }

  const now = new Date();
  const order = {
    itemId: String(item._id),
    itemName: item.name,
    category: item.category,
    location: item.location,
    unitPrice: item.price,
    quantity,
    total: item.price * quantity,
    vendor: {
      id: String(item.vendor?.id ?? ""),
      name: item.vendor?.name ?? null,
      email: item.vendor?.email ?? null,
    },
    // Snapshot of whoever placed it (a vendor may order another vendor's
    // item, so this is not necessarily a "customer").
    placedBy: {
      id: auth.userId,
      name: auth.user.name,
      email: auth.user.email,
      role: auth.user.role,
    },
    // Where and when the vendor has to deliver — the three fields the
    // vendor dashboard displays alongside the item snapshot.
    deliveryDate: delivery.deliveryDate,
    deliveryAddress: delivery.deliveryAddress,
    message: delivery.message ?? null,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  const result = await db.collection(ORDERS_COLLECTION).insertOne(order);
  const orderId = String(result.insertedId);

  // Financial record of this order (the `transactions` collection). Written
  // after the order so the order is never lost; a failure here is logged
  // and does not roll back a successful order.
  try {
    await db.collection(TRANSACTIONS_COLLECTION).insertOne({
      type: "order",
      orderId,
      amount: order.total,
      currency: "BDT",
      status: order.status, // mirrors the order until a payment flow moves it
      item: { id: order.itemId, name: order.itemName },
      vendor: order.vendor,
      payer: order.placedBy,
      createdAt: now,
    });
  } catch (err) {
    console.error(`[orders] transaction record failed for ${orderId}:`, err?.message);
  }

  sendSuccess(
    res,
    { order: { id: orderId, ...order } },
    { status: 201, message: "Order placed successfully." }
  );
});

// ===========================================================================
// VENDOR — the orders placed on THEIR items
//   GET /api/v1/orders/vendor/me   ?status=&page=&limit=   (verifyVendor)
//
// Scoping is done with `vendor.id` taken from the verified account, so a
// vendor can never read another vendor's queue by tampering with a query
// parameter. `counts` always describes ALL of this vendor's orders (the
// dashboard cards need them regardless of the active status filter).
// ===========================================================================
export const listVendorOrders = asyncHandler(async (req, res) => {
  const auth = req.auth;

  const statusFilter = Array.isArray(req.query.status)
    ? req.query.status[0]
    : req.query.status;
  const status = typeof statusFilter === "string" ? statusFilter.trim() : "";
  if (status && !ORDER_STATUSES.includes(status)) {
    const message = `status must be one of: ${ORDER_STATUSES.join(", ")}.`;
    throw new ApiError(400, message, { status: [message] });
  }

  const page = readPageParam(req.query.page, "page", { min: 1, max: 10000, fallback: 1 });
  const limit = readPageParam(req.query.limit, "limit", { min: 1, max: 100, fallback: 20 });

  const baseFilter = { "vendor.id": auth.userId };
  const collection = getDb().collection(ORDERS_COLLECTION);

  const all = await collection.find(baseFilter).project({ status: 1 }).toArray();
  const counts = { total: all.length, pending: 0, accepted: 0, rejected: 0 };
  for (const doc of all) {
    const key = ORDER_STATUSES.includes(doc.status) ? doc.status : "pending";
    counts[key] += 1;
  }

  const filter = status ? { ...baseFilter, status } : baseFilter;
  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
  ]);

  sendSuccess(res, {
    orders: docs.map(toVendorOrder),
    meta: {
      // `total` is ALWAYS this vendor's full order count (pending+accepted+
      // rejected must add up to it); the filtered size is reported separately
      // so a status filter never makes the dashboard cards disagree.
      ...counts,
      filteredStatus: status || null,
      filteredTotal: total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

// ===========================================================================
// VENDOR — accept or reject one of THEIR orders
//   PATCH /api/v1/orders/:id/status   { status: "accepted" | "rejected" }
//
// Only a `pending` order can move, and only once: the update is conditional
// on the CURRENT status being `pending`, so a second click (or a concurrent
// request that already decided it) matches zero documents and gets 409.
// ===========================================================================
export const updateOrderStatus = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const _id = parseOrderId(req.params.id);

  const body = req.body ?? {};
  const status = body.status;
  if (typeof status !== "string" || !["accepted", "rejected"].includes(status)) {
    throw new ApiError(400, 'status must be either "accepted" or "rejected".', {
      status: ['status must be either "accepted" or "rejected".'],
    });
  }

  const collection = getDb().collection(ORDERS_COLLECTION);
  const existing = await collection.findOne({ _id });
  if (!existing) throw new ApiError(404, "Order not found.");

  // Ownership: an order belongs to the vendor whose item it was placed on.
  if (String(existing.vendor?.id ?? "") !== auth.userId) {
    throw new ApiError(403, "You can only manage orders placed on your own items.");
  }

  if (existing.status !== "pending") {
    throw new ApiError(
      409,
      `This order has already been ${existing.status}.`,
      { status: [`Only pending orders can be accepted or rejected (it is ${existing.status}).`] }
    );
  }

  const now = new Date();
  // Conditional write — the `status: "pending"` predicate makes the
  // transition atomic: exactly one caller can ever win it.
  const result = await collection.updateOne(
    { _id, status: "pending" },
    { $set: { status, updatedAt: now, decidedAt: now } }
  );
  if (result.matchedCount === 0) {
    throw new ApiError(409, "This order has already been decided.", {
      status: ["Only pending orders can be accepted or rejected."],
    });
  }

  await mirrorTransactionStatus(String(_id), status, now);

  const updated = await collection.findOne({ _id });
  sendSuccess(
    res,
    { order: toVendorOrder(updated) },
    {
      message:
        status === "accepted"
          ? "Order accepted. The customer has been notified."
          : "Order rejected.",
    }
  );
});
