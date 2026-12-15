import { getDb } from "../config/db.js";
import { ApiError, sendSuccess, asyncHandler } from "../utils/apiResponse.js";
import {
  MENU_COLLECTION,
  activeItemLimit,
  effectivePlan,
} from "../utils/menu.js";
import { userIdFilter } from "../middleware/auth.js";

// ---------------------------------------------------------------------------
// Vendor subscription.
//
//   GET   /api/v1/subscription/me        current plan + usage   (verifyVendor)
//   GET   /api/v1/subscription/payments  payment history        (verifyVendor)
//   POST  /api/v1/subscription/upgrade   activate Premium       (verifyVendor)
//
// There is no payment gateway in this build: `upgrade` records a real
// document in `transactions` (type "subscription", status "paid",
// method "simulated") and then activates Premium for 30 days. The payment
// record is written FIRST — if it cannot be stored the upgrade is refused,
// so Premium is never granted for an unrecorded payment.
//
// Plan resolution lives in utils/menu.js → effectivePlan(): `premium` only
// counts while `subscriptionExpiresAt` is in the future, so an expired
// account falls back to the free cap without losing its stored flag.
// ---------------------------------------------------------------------------

const USER_COLLECTION = "user";
const TRANSACTIONS_COLLECTION = "transactions";

const PREMIUM_PRICE = 499; // BDT
const PREMIUM_PERIOD_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The two plans the dashboard renders — prices live here, not in the UI. */
export const PLAN_CATALOG = [
  {
    id: "free",
    name: "Free",
    price: 0,
    periodDays: null,
    activeLimit: 3,
    description: "Everything you need to list and sell your first pizzas.",
  },
  {
    id: "premium",
    name: "Premium",
    price: PREMIUM_PRICE,
    periodDays: PREMIUM_PERIOD_DAYS,
    activeLimit: null,
    description: "Unlimited active menu items for a growing kitchen.",
  },
];

/** Only claims that the backend actually enforces. */
export const PREMIUM_BENEFITS = [
  "Unlimited active menu items — Free is capped at 3",
  "Keep every item available at once, with no need to switch others off",
  "Turn items back on without hitting the free-plan limit",
  "Applies instantly, with a visible expiry date on your dashboard",
];

/** Load the caller's user document (401 if the account vanished). */
async function loadSelf(auth) {
  const user = await getDb()
    .collection(USER_COLLECTION)
    .findOne(userIdFilter(auth.userId), {
      projection: {
        subscriptionPlan: 1,
        subscriptionExpiresAt: 1,
      },
    });
  if (!user) throw new ApiError(401, "Account no longer exists.");
  return user;
}

/** The subscription payload shared by `me` and `upgrade`. */
async function buildSubscription(user, auth) {
  const storedPlan = user.subscriptionPlan === "premium" ? "premium" : "free";
  const plan = effectivePlan(user);
  const expiresAt =
    storedPlan === "premium" ? (user.subscriptionExpiresAt ?? null) : null;
  const status =
    plan === "premium" ? "active" : storedPlan === "premium" ? "expired" : "free";

  const activeCount = await getDb()
    .collection(MENU_COLLECTION)
    .countDocuments({ "vendor.id": auth.userId, isActive: true });
  const limit = activeItemLimit(plan);

  return {
    plan,
    storedPlan,
    status,
    expiresAt,
    activeCount,
    activeLimit: limit === Infinity ? null : limit,
    // What a create call would do right now (the menu endpoint re-checks it).
    canCreate: activeCount < limit,
    price: plan === "premium" ? 0 : PREMIUM_PRICE,
    plans: PLAN_CATALOG,
    benefits: PREMIUM_BENEFITS,
  };
}

// ===========================================================================
// VENDOR — current subscription status
//   GET /api/v1/subscription/me
// ===========================================================================
export const getSubscription = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const user = await loadSelf(auth);
  sendSuccess(res, { subscription: await buildSubscription(user, auth) });
});

// ===========================================================================
// VENDOR — payment history (documents where THIS vendor was the payer)
//   GET /api/v1/subscription/payments   ?page=&limit=
// ===========================================================================
export const listPayments = asyncHandler(async (req, res) => {
  const auth = req.auth;

  const page = readInt(req.query.page, "page", { min: 1, max: 10000, fallback: 1 });
  const limit = readInt(req.query.limit, "limit", { min: 1, max: 100, fallback: 20 });

  const filter = { type: "subscription", "payer.id": auth.userId };
  const collection = getDb().collection(TRANSACTIONS_COLLECTION);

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
    payments: docs.map((doc) => ({
      id: String(doc._id),
      type: doc.type,
      amount: doc.amount ?? 0,
      currency: doc.currency ?? "BDT",
      status: doc.status ?? "paid",
      plan: doc.plan ?? null,
      periodDays: doc.periodDays ?? null,
      method: doc.method ?? null,
      createdAt: doc.createdAt ?? null,
    })),
    meta: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
  });
});

// ===========================================================================
// VENDOR — activate (or renew) Premium
//   POST /api/v1/subscription/upgrade
//
// Idempotency: an account that is currently premium is rejected with 409
// before anything is written, so a double-click cannot buy twice.
// ===========================================================================
export const upgradePlan = asyncHandler(async (req, res) => {
  const auth = req.auth;
  const users = getDb().collection(USER_COLLECTION);
  const user = await loadSelf(auth);

  if (effectivePlan(user) === "premium") {
    throw new ApiError(409, "Your account is already on the Premium plan.", {
      plan: ["Premium is already active on this account."],
    });
  }

  const now = new Date();

  // A renewal extends whatever premium time is still left; a first purchase
  // (or an expired one) starts a full period from now.
  const previousExpiry =
    user.subscriptionPlan === "premium" && user.subscriptionExpiresAt
      ? new Date(user.subscriptionExpiresAt)
      : null;
  const extendsPrevious =
    previousExpiry !== null &&
    !Number.isNaN(previousExpiry.getTime()) &&
    previousExpiry.getTime() > now.getTime();
  const base = extendsPrevious ? previousExpiry : now;
  const expiresAt = new Date(base.getTime() + PREMIUM_PERIOD_DAYS * MS_PER_DAY);

  // 1. Record the payment. If this fails nothing is granted.
  let paymentId;
  try {
    const payment = await getDb().collection(TRANSACTIONS_COLLECTION).insertOne({
      type: "subscription",
      amount: PREMIUM_PRICE,
      currency: "BDT",
      status: "paid",
      method: "simulated",
      plan: "premium",
      periodDays: PREMIUM_PERIOD_DAYS,
      item: { id: "premium", name: "Premium plan" },
      vendor: { id: auth.userId, name: auth.user.name, email: auth.user.email },
      payer: {
        id: auth.userId,
        name: auth.user.name,
        email: auth.user.email,
        role: auth.user.role,
      },
      createdAt: now,
    });
    paymentId = String(payment.insertedId);
  } catch (err) {
    console.error("[subscription] payment record failed:", err?.message);
    throw new ApiError(500, "We could not record your payment. Please try again.");
  }

  // 2. Activate Premium for the paid period.
  await users.updateOne(userIdFilter(auth.userId), {
    $set: { subscriptionPlan: "premium", subscriptionExpiresAt: expiresAt },
  });

  const updated = await loadSelf(auth);
  sendSuccess(
    res,
    { subscription: await buildSubscription(updated, auth), paymentId },
    {
      status: 201,
      message: `Premium is active until ${expiresAt.toISOString().slice(0, 10)}.`,
    }
  );
});

/** Integer query param (absent → fallback, malformed → 400). */
function readInt(value, field, { min, max, fallback }) {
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
