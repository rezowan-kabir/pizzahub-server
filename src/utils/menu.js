// ---------------------------------------------------------------------------
// Shared menu rules — imported by BOTH the menu controller (CRUD/listing)
// and the order controller (orderability), so there is exactly one place
// that defines what "visible" and "orderable" mean.
// ---------------------------------------------------------------------------

export const MENU_COLLECTION = "menu";

// Approval workflow. `status` is the source of truth on write; `isApproved`
// is mirrored (isApproved === (status === "approved")) on every write so the
// long-standing public filter and the order flow keep working unchanged.
//   pending  → created by a vendor, waiting for an admin
//   approved → visible in the public catalog
//   rejected → never public, still manageable by its owner
export const MENU_STATUSES = ["pending", "approved", "rejected"];
export const isMenuStatus = (value) => MENU_STATUSES.includes(value);

/** Both approval columns, always written together. */
export function approvalFields(status) {
  return { status, isApproved: status === "approved" };
}

/**
 * Public visibility: APPROVED and ACTIVE — nothing else can ever surface.
 * The extra `status` guard means a document whose `isApproved` flag drifted
 * away from its `status` still cannot leak, and documents written before the
 * `status` column existed (status missing) are unaffected.
 */
export const VISIBLE_MENU_FILTER = {
  isApproved: true,
  isActive: true,
  status: { $ne: "rejected" },
};

// ---------------------------------------------------------------------------
// Subscription plan limits (plan is read from the database on every request
// by middleware/auth.js — never from the token or the request body).
//   free     → at most 3 ACTIVE items at a time
//   premium  → unlimited
// The limit is enforced on transitions that would INCREASE the number of
// active items (creating one, switching one back on). Items that are already
// active stay live until their owner turns them off — a plan change never
// silently hides a menu that is already public.
// ---------------------------------------------------------------------------
export const FREE_ACTIVE_ITEM_LIMIT = 3;

export function activeItemLimit(plan) {
  return plan === "premium" ? Infinity : FREE_ACTIVE_ITEM_LIMIT;
}

/** Human readable limit for API messages ("unlimited" for premium). */
export function describeActiveItemLimit(plan) {
  return plan === "premium"
    ? "unlimited"
    : `${FREE_ACTIVE_ITEM_LIMIT} active menu items`;
}

/**
 * Plan a stored user document CURRENTLY grants — the single place where the
 * `premium` flag is resolved against its expiry:
 *   - `premium` with no expiry (seeded/grandfathered accounts) stays premium;
 *   - `premium` with a past expiry falls back to `free`;
 *   - anything else is `free`.
 * The stored `subscriptionPlan` column is never rewritten here — an expired
 * premium account keeps its flag so a later upgrade can extend it.
 */
export function effectivePlan(user) {
  const plan = user?.subscriptionPlan || "free";
  if (plan !== "premium") return "free";

  const expires = user?.subscriptionExpiresAt;
  if (!expires) return "premium";
  const at = new Date(expires);
  if (Number.isNaN(at.getTime())) return "premium";
  return at.getTime() > Date.now() ? "premium" : "free";
}
