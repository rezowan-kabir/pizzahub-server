# PizzaHub API

Request/response reference for the Express backend.

- Base URL: `http://localhost:5000`
- All feature routes live under `/api/v1`
- Health check: `GET /` or `GET /health`
- Examples below use `http://localhost:5000/api/v1/...`

---

## Contents

1. [Conventions](#1-conventions)
2. [Authentication & roles](#2-authentication--roles)
3. [Menu — public catalog](#3-menu--public-catalog)
4. [Menu — vendor management](#4-menu--vendor-management)
5. [Menu — admin moderation](#5-menu--admin-moderation)
6. [Image upload](#6-image-upload)
7. [Orders](#7-orders)
8. [Subscription](#8-subscription)
9. [Transactions](#9-transactions)
10. [Status codes & errors](#10-status-codes--errors)
11. [Business rules](#11-business-rules)

---

## 1. Conventions

### Response envelope

Every response uses the same two shapes. The client wrapper
(`pizzahub-client/src/lib/api.ts`) unwraps `data` and throws `ApiClientError`
carrying `message` / `errors`.

```jsonc
// success
{ "success": true, "data": { /* payload */ }, "message": "optional text" }

// failure
{ "success": false, "message": "Human readable reason", "errors": { /* optional */ } }
```

`errors` is a map of `field → string[]`. It is present for validation
failures (HTTP 400) and lists **every** problem found in one pass, not just
the first.

### HTTP methods & body

- `GET`, `DELETE` — no body.
- `POST`, `PATCH` — `Content-Type: application/json` unless stated otherwise.
- Unknown JSON keys are ignored; `id` / `_id` are ignored.
- Sending a field the server owns is a **400** (see
  [server-assigned fields](#server-assigned-fields)).

### Query parameters

Empty strings are treated as absent. When a parameter is repeated
(`?category=a&category=b`) only the first value is used.

---

## 2. Authentication & roles

Tokens are issued by Better Auth on the Next.js side
(`POST /api/auth/sign-in/email`, token read from `GET /api/auth/token`) and
verified by this server against the remote JWKS. Send them as:

```http
Authorization: Bearer <jwt>
```

The JWT carries identity only. **Role and subscription plan are re-read from
the database on every request** — a tampered token, a stale token, or a body
claiming `role: "admin"` changes nothing.

| Guard | Route middleware | Fails with |
| --- | --- | --- |
| any signed-in user | `verifyToken` | `401` |
| customer only | `verifyCustomer` | `401` / `403` |
| vendor only | `verifyVendor` | `401` / `403` |
| admin only | `verifyAdmin` | `401` / `403` |
| vendor **or** admin | `verifyVendorOrAdmin` | `401` / `403` |
| optional identity | `optionalAuth` | never fails; guests proceed |

Role checks answer "may this *kind* of user call this endpoint?". Ownership
answers "may this user touch *this* document?" and is checked inside the
controller against `document.vendor.id`.

### Identity endpoints

| Method | Path | Access | Success payload |
| --- | --- | --- | --- |
| `GET` | `/api/v1/auth/me` | any signed-in user | `{ user }` |
| `GET` | `/api/v1/auth/customer` | customer | `{ user, scope: "customer" }` |
| `GET` | `/api/v1/auth/vendor` | vendor | `{ user, scope: "vendor" }` |
| `GET` | `/api/v1/auth/admin` | admin | `{ user, scope: "admin" }` |

`401` when the token is missing/malformed/expired, `403` when the role does
not match.

---

## 3. Menu — public catalog

### `GET /api/v1/menu`

List approved, active items with search, filtering, sorting and pagination.
No authentication required.

**Query parameters**

| Param | Type | Default | Notes |
| --- | --- | --- | --- |
| `search` | string | — | Case-insensitive substring match on the item **name**. Regex metacharacters are escaped, so `c++` matches literally. |
| `category` | string | — | Exact match against the `category` facet. |
| `location` | string | — | Exact match against the `location` facet. |
| `minPrice` | number ≥ 0 | — | `price >= minPrice`. |
| `maxPrice` | number ≥ 0 | — | `price <= maxPrice`. |
| `sortBy` | `name` \| `price` \| `createdAt` \| `prepTimeMinutes` | `name` | Whitelisted; anything else → 400. |
| `sortOrder` | `asc` \| `desc` | `asc` | Whitelisted; anything else → 400. |
| `sort` | legacy | — | `price-asc` \| `price-desc` \| `default`. Kept for existing clients; `sortBy`/`sortOrder` win when both are sent. |
| `featured` | `true` | `false` | Only featured items. |
| `page` | integer ≥ 1 | `1` | Max `10000`. |
| `limit` | integer ≥ 1 | `50` | **Clamped** to `100` (asking for 500 is not an error). |

`minPrice > maxPrice` → `400`.

**Success — `200`**

```jsonc
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "6b1ebede6af77a92e1fca2f6",
        "name": "Four Cheese Fantasy",
        "category": "Premium",
        "price": 850,
        "location": "Banani",
        "shortDescription": "Mozzarella, parmesan, gorgonzola and ricotta.",
        "image": "https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?w=1400&q=75&fm=jpg",
        "images": ["https://images.unsplash.com/photo-…", "https://images.unsplash.com/photo-…"],
        "vendorName": "Vic Vendor",
        "prepTimeMinutes": 19,
        "featured": false
      }
    ],
    "categories": ["Beef", "Chicken", "Classic", "…"],
    "locations": ["Banani", "Bashundhara", "Dhanmondi", "…"],
    "meta": {
      "total": 33,          // matches ALL items for this filter, ignoring page/limit
      "count": 2,           // items on THIS page
      "limit": 2,
      "page": 1,
      "pages": 17,
      "sort": "price-desc", // legacy value, kept for old clients
      "sortBy": "price",
      "sortOrder": "desc",
      "search": "",
      "category": "",
      "location": "",
      "minPrice": null,
      "maxPrice": null,
      "featured": false
    }
  }
}
```

`categories` and `locations` are facets computed over **all** visible items,
so the filter options never depend on the current page or filter
combination. Every item returned is covered by both facets.

**Errors**

```jsonc
// 400 — unknown sortBy
{ "success": false,
  "message": "sortBy must be one of: name, price, createdAt, prepTimeMinutes.",
  "errors": { "sortBy": ["sortBy must be one of: name, price, createdAt, prepTimeMinutes."] } }

// 400 — contradictory price range
{ "success": false,
  "message": "minPrice cannot be greater than maxPrice.",
  "errors": { "minPrice": ["minPrice cannot be greater than maxPrice."] } }
```

Other 400 cases: non-numeric / out-of-range `minPrice`, `maxPrice`,
`page`, `limit`; `sortOrder` other than `asc`/`desc`; unknown legacy `sort`.
A page past the end is **not** an error — it returns `200` with
`items: []`.

---

### `GET /api/v1/menu/:id`

Item detail. Works for guests; an accepted token adds private fields.

- Guests and non-owners only ever receive `APPROVED + ACTIVE` items —
  otherwise `404` (never `403`, so ids cannot be probed).
- The owning vendor and admins also receive their own pending / rejected /
  switched-off items, plus a `management` block.

`:id` must be a canonical 24-hex ObjectId; anything else → `404`.

**Success — `200` (guest)**

```jsonc
{
  "success": true,
  "data": {
    "item": {
      "id": "6b1d8e9650c262c04ebaabe1",
      "name": "Margherita Classica",
      "category": "Classic",
      "price": 480,
      "location": "Dhanmondi",
      "shortDescription": "San Marzano tomato, fior di latte and fresh basil on our 48-hour dough.",
      "images": ["…", "…", "…"],
      "vendorName": "Vic Vendor",
      "prepTimeMinutes": 18,
      "featured": true,
      "details": null,          // private block — null for guests
      "management": null,       // owner/admin block — null for everyone else
      "access": { "authenticated": false, "canOrder": false, "reason": "GUEST" }
    }
  }
}
```

**Success — `200` (authenticated)**

```jsonc
"details": {
  "description": "…",
  "ingredients": ["…"],
  "allergens": ["Gluten"],
  "vendor": { "id": "…", "name": "Vic Vendor", "email": "vic2@test.dev", "phone": null, "since": null }
},
"management": {                 // present ONLY for the owner or an admin
  "status": "pending",          // pending | approved | rejected
  "isActive": true,
  "isApproved": false
},
"access": { "authenticated": true, "canOrder": true, "reason": null }
```

`access.reason` explains a `canOrder: false`:

| `reason` | Meaning |
| --- | --- |
| `GUEST` | Not signed in. |
| `ADMIN` | Admins never place customer orders. |
| `OWN_ITEM` | A vendor viewing their own item. |
| `null` | `canOrder` is `true`. |

A non-public item always reports `canOrder: false`, regardless of role.

**Errors:** `404` for malformed/unknown/hidden ids.

---

## 4. Menu — vendor management

### `GET /api/v1/menu/vendor/me`

The caller's **own** items (never another vendor's) plus plan usage.
`verifyVendor`.

| Param | Type | Notes |
| --- | --- | --- |
| `status` | `pending` \| `approved` \| `rejected` | Optional filter. Any other value → `400`. |

**Success — `200`**

```jsonc
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "…",
        "name": "Belgian Chocolate Mousse",
        "category": "Dessert",
        "price": 290,
        "location": "Gulshan",
        "shortDescription": "Light and creamy mousse made with Belgian chocolate.",
        "description": "A light and airy chocolate mousse…",
        "ingredients": ["Belgian chocolate", "Fresh cream", "Eggs"],
        "allergens": ["Dairy", "Eggs"],
        "images": ["https://…", "https://…"],
        "image": "https://…",          // first image, convenience field
        "vendorId": "6b1d6c4a7572a83aa4cf7bab",
        "vendorName": "Vic Vendor",
        "prepTimeMinutes": 10,
        "featured": true,
        "status": "approved",
        "isActive": true,
        "isApproved": true,
        "createdAt": "2026-12-13T12:00:00.000Z",
        "updatedAt": "2026-12-13T12:00:00.000Z"
      }
    ],
    "meta": {
      "total": 26, "active": 26, "inactive": 0,
      "pending": 0, "approved": 26, "rejected": 0,
      "filteredStatus": "approved",   // or null
      "plan": "free",
      "activeLimit": 3,               // null for premium (unlimited)
      "activeCount": 26,
      "canCreate": false              // activeCount < activeLimit
    }
  }
}
```

Counts in `meta` always describe **all** of the vendor's items, even when
`status` filters `items`.

**Errors:** `401` no/garbage token · `403` customer or admin · `400` bad `status`.

---

### `POST /api/v1/menu`

Create an item. `verifyVendor`. Identity and ownership come from the JWT;
the body cannot influence them.

**Request body**

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `name` | string | yes | 3–120 chars |
| `category` | string | yes | 1–60 chars |
| `price` | number | yes | 1–100000 |
| `location` | string | yes | 1–80 chars |
| `shortDescription` | string | no | 1–200 chars |
| `description` | string | no | 1–3000 chars |
| `ingredients` | string[] | no | ≤ 40 entries, each 1–120 chars |
| `allergens` | string[] | no | ≤ 20 entries, each 1–60 chars |
| `prepTimeMinutes` | integer | no | 1–240 |
| `images` | string[] | no | ≤ 10 entries, each a valid `http(s)` URL ≤ 2048 chars |
| `featured` | boolean | no | **Admin only** — a vendor sending it gets `400` |

When `shortDescription` is omitted but `description` is present, the short
text is derived from the first 160 characters of `description`.

**Success — `201`**

```jsonc
{
  "success": true,
  "message": "Menu item created and submitted for approval.",
  "data": {
    "item": {
      "id": "6b1ec71c9c0e7b4b0662675",
      "name": "E2E Under Cap Pie",
      "status": "pending",       // always — never approved by creation
      "isActive": true,          // created active…
      "isApproved": false,       // …but not yet public
      "featured": false,         // vendors cannot self-feature
      "vendorId": "…", "vendorName": "…",
      "…": "…"
    }
  }
}
```

**Errors**

- `401` no/garbage token · `403` non-vendor · `403` free plan at its cap.
- `400` validation — all problems reported together:

```jsonc
{
  "success": false,
  "message": "Invalid menu item data.",
  "errors": {
    "name":    ["name must be between 3 and 120 characters."],
    "price":   ["price must be a number."],
    "location":["location is required."]
  }
}
```

#### Server-assigned fields

Sending any of these is `400` — an escalation attempt is reported, not
silently dropped:

| Field | Message |
| --- | --- |
| `vendor`, `vendorId` | taken from your verified account, not the request body |
| `status` | assigned by the server (new items start as `pending`) |
| `isApproved` | changed through `PATCH /:id/approval` |
| `isActive` | changed through `PATCH /:id/availability` |
| `createdAt`, `updatedAt` | set by the server |

```jsonc
{ "success": false, "message": "These fields are managed by the server.",
  "errors": { "status": ["status is assigned by the server (new items start as pending)."] } }
```

`featured` is rejected with its own message: *"Only an admin can change the
featured flag."*

---

### `PATCH /api/v1/menu/:id`

Partial update of an item you own. `verifyVendorOrAdmin` **plus** ownership
(an admin may moderate any item; a vendor only their own).

Body is the same table as `POST`, minus requirement — **at least one
updatable field** must be present, otherwise `400`
(`No updatable field was found in the request body.`). The
server-assigned fields are rejected exactly as on create. Approval state and
availability are **not** changed by this endpoint.

**Success — `200`**

```jsonc
{ "success": true, "message": "Menu item updated.", "data": { "item": { /* full vendor shape */ } } }
```

**Errors:** `404` malformed/unknown id · `403` not the owner (vendor role) ·
`401` unauthenticated · `400` validation.

---

### `PATCH /api/v1/menu/:id/availability`

Switch an item on or off. `verifyVendorOrAdmin` + ownership.

```jsonc
{ "isActive": false }
```

`isActive` must be a boolean — anything else → `400`
(`isActive must be a boolean.`).

Switching **off** is always allowed (it only reduces the active count).
Switching **on** counts against the *item owner's* plan cap, so a free-plan
vendor at 3 active items gets `403` even when an admin is doing the
moderation. Sending the value the item already has is a no-op (`200`,
document re-read).

**Success — `200`**

```jsonc
{ "success": true, "message": "Item is now available.", "data": { "item": { "isActive": true, "…": "…" } } }
```

**Errors:** `404` · `403` not owner / over the free-plan cap · `400` bad body.

---

### `DELETE /api/v1/menu/:id`

Delete an item you own. `verifyVendorOrAdmin` + ownership.

**Success — `200`**

```jsonc
{ "success": true, "message": "Menu item deleted.", "data": { "id": "…", "deleted": true } }
```

Orders keep their own snapshot (`itemName`, `unitPrice`, `vendor`), so
deleting an item never rewrites order history. Deleting twice → `404`.

---

## 5. Menu — admin moderation

### `PATCH /api/v1/menu/:id/approval`

Approve, reject, or return an item to review. `verifyAdmin` only.

```jsonc
{ "status": "approved" }   // "pending" | "approved" | "rejected"
```

Any other value (or a missing `status`) → `400`
(`status must be one of: pending, approved, rejected.`).

`status` is the source of truth; the legacy `isApproved` column is mirrored
on every write (`isApproved === (status === "approved")`), so the public
filter and the order flow keep working unchanged.

**Success — `200`**

```jsonc
{ "success": true, "message": "Menu item approved.",
  "data": { "item": { "status": "approved", "isApproved": true, "…": "…" } } }
```

| Transition | Effect |
| --- | --- |
| → `approved` | Item becomes public **if it is also active**, and orderable. |
| → `rejected` | Never public, never orderable — but still listed and editable by its owner. |
| → `pending` | Back in the review queue; hidden from the public API. |

**Errors:** `401` no token · `403` non-admin · `404` unknown/malformed id.

---

## 6. Image upload

### `POST /api/v1/menu/:id/images`

`multipart/form-data`, one file per request. `verifyVendorOrAdmin` +
ownership — **auth runs before the body is parsed**, so an unauthenticated
request never has its file buffered.

| Part | Required | Notes |
| --- | --- | --- |
| `image` | yes* | *`file` is accepted as an alias. |

**Validation, in order**

1. Declared MIME type must be `image/jpeg`, `image/png`, `image/webp` or
   `image/gif` → otherwise `400` *"Unsupported image type …"*.
2. Size ≤ **5 MB** (`MAX_IMAGE_BYTES`) → otherwise `400`
   *"Image must be 5 MB or smaller."*
3. Magic bytes are sniffed from the buffer, so a spoofed `Content-Type`
   cannot smuggle a non-image through → `400` *"The uploaded file is not a
   valid image."* or *'Content type "…" does not match the file contents …'*.
4. The item may hold at most **10** images → otherwise `400`.

The bytes are forwarded straight to ImgBB from server memory (nothing is
written to disk) and the returned URL is appended to the item's `images`
array in MongoDB.

**The API key never leaves the server.** `IMGBB_API_KEY` is read from `.env`,
placed only on the outbound query string, and is never logged, echoed in an
error body, or returned to a client.

**Success — `201`**

```jsonc
{
  "success": true,
  "message": "Image uploaded.",
  "data": {
    "image": "https://i.ibb.co/…/image.png",
    "item": { "images": ["…", "…", "https://i.ibb.co/…/image.png"], "…": "…" }
  }
}
```

**Errors**

| Status | Cause |
| --- | --- |
| `401` / `403` | Not authenticated / not the owner or an admin. |
| `400` | Missing file, bad type, oversized, spoofed content, over the 10-image cap. |
| `404` | Unknown or malformed item id. |
| `503` | `IMGBB_API_KEY` not configured — *"Image upload is not configured on this server. Set IMGBB_API_KEY in the server .env."* |
| `502` | ImgBB rejected the upload, returned a non-JSON body, or was unreachable. The message stays generic; host error text is never leaked. |

A failed upload stores nothing — the item's `images` array is untouched.

---

## 7. Orders

### `POST /api/v1/orders`

Place an order. `verifyToken` (any role; the role rules are applied in the
controller against the database-backed user).

**Request body**

| Field | Type | Required | Constraints |
| --- | --- | --- | --- |
| `itemId` | string | yes | Canonical 24-hex menu id → else `400` |
| `quantity` | integer | no (default `1`) | 1–20 → else `400` |
| `deliveryDate` | string | yes | `YYYY-MM-DD`, a real calendar date, today … today+90d → else `400` |
| `deliveryAddress` | string | yes | 3–200 characters (trimmed) → else `400` |
| `message` | string | no | ≤500 characters (trimmed); omit or `""` → stored as `null` |

**Authorization (all server-side)**

| Caller | Result |
| --- | --- |
| admin | `403` *"Admins cannot place customer orders."* |
| vendor, own item | `403` *"Vendors cannot order their own items."* |
| vendor, another vendor's item | allowed |
| customer | allowed |
| any, item not `APPROVED + ACTIVE` | `404` *"Menu item not found."* (pending/rejected/inactive ids are unreachable) |

**Success — `201`**

```jsonc
{
  "success": true,
  "message": "Order placed successfully.",
  "data": {
    "order": {
      "id": "6b1ecb14c9c0e7b4b066267f",
      "itemId": "…",
      "itemName": "Margherita Classica",   // snapshot — survives item edits/deletion
      "category": "Classic",
      "location": "Dhanmondi",
      "unitPrice": 480,
      "quantity": 2,
      "total": 960,
      "deliveryDate": "2026-12-20",
      "deliveryAddress": "House 12, Road 5, Gulshan Avenue, Dhaka",
      "message": "Ring the bell twice, no onions please…",
      "vendor": { "id": "…", "name": "Vic Vendor", "email": "vic2@test.dev" },
      "placedBy": { "id": "…", "name": "…", "email": "cara@test.dev", "role": "customer" },
      "status": "pending",
      "createdAt": "…", "updatedAt": "…"
    }
  }
}
```

**Errors:** `401` · `400` bad `itemId`, `quantity`, `deliveryDate`,
`deliveryAddress` or `message` (the `errors` map names each field) · `404`
hidden/unknown item · `403` admin or own-item.

### `GET /api/v1/orders/vendor/me`

The orders placed on **the caller's own items** — `verifyVendor`. Scoping
uses `vendor.id` from the verified account, so a tampered query parameter
can never expose another vendor's queue.

**Query parameters**

| Param | Default | Constraints |
| --- | --- | --- |
| `status` | *(all)* | `pending` \| `accepted` \| `rejected` → else `400` |
| `page` | `1` | integer 1–10000 → else `400` |
| `limit` | `20` | integer 1–100 → else `400` |

**Success — `200`**

```jsonc
{
  "success": true,
  "data": {
    "orders": [
      {
        "id": "…",
        "itemId": "…", "itemName": "Margherita Classica",
        "category": "Classic", "location": "Dhanmondi",
        "unitPrice": 480, "quantity": 2, "total": 960,
        "deliveryDate": "2026-12-20",       // null for orders placed before delivery fields existed
        "deliveryAddress": "…",             // null likewise
        "message": "…",                     // null when the customer added none
        "vendor": { "id": "…", "name": "Vic Vendor", "email": "vic2@test.dev" },
        "placedBy": { "id": "…", "name": "…", "email": "cara@test.dev", "role": "customer" },
        "status": "pending",                // pending | accepted | rejected
        "decidedAt": null,                  // set once the order is accepted/rejected
        "createdAt": "…"
      }
    ],
    "meta": {
      "total": 14,              // ALWAYS all of this vendor's orders (cards)
      "pending": 14, "accepted": 0, "rejected": 0,
      "filteredStatus": "pending",  // null when no ?status= was given
      "filteredTotal": 14,      // size of the CURRENT filter
      "page": 1, "limit": 20, "pages": 1
    }
  }
}
```

`meta.total` is deliberately the unfiltered count so the dashboard's
pending/accepted/rejected cards always add up; the filtered size is
`meta.filteredTotal`.

### `PATCH /api/v1/orders/:id/status`

Accept or reject one order — `verifyVendor`. Body:
`{ "status": "accepted" | "rejected" }` → else `400`.

| Situation | Result |
| --- | --- |
| order belongs to another vendor | `403` |
| unknown or malformed id | `404` |
| order already accepted/rejected | `409` |
| first decision on a `pending` order | `200` — the write is conditional on `status: "pending"`, so exactly one caller can ever win it (race-safe); the mirrored `transactions` doc is updated too |

The order carries `decidedAt` after the decision. There is no undo.

**Errors:** `401` · `400` bad/missing `status` · `403` not your order ·
`404` unknown id · `409` already decided.

---

## 8. Subscription

Vendor-only subscription endpoints — all three require `verifyVendor`.

### `GET /api/v1/subscription/me`

Current plan, status and usage for the caller.

```jsonc
{
  "success": true,
  "data": {
    "subscription": {
      "plan": "free",            // EFFECTIVE plan (expiry-aware, see §11)
      "storedPlan": "premium",   // the raw flag on the user document
      "status": "expired",       // active | free | expired
      "expiresAt": null,         // premium expiry (ISO) when storedPlan=premium
      "activeCount": 3,          // the vendor's currently active items
      "activeLimit": 3,          // null = unlimited
      "canCreate": false,        // would POST /api/v1/menu succeed right now?
      "price": 499,              // what an upgrade costs right now (0 while premium)
      "plans": [ /* plan catalog: free / premium, prices live server-side */ ],
      "benefits": [ /* premium claims the backend actually enforces */ ]
    }
  }
}
```

### `GET /api/v1/subscription/payments`

Payment history — documents in `transactions` where **this vendor was the
payer** (`type: "subscription"`), newest first. `?page=&limit=` (defaults
`1` / `20`, same integer rules as the order list → else `400`).

```jsonc
{
  "success": true,
  "data": {
    "payments": [
      {
        "id": "…",
        "type": "subscription",
        "amount": 499, "currency": "BDT",
        "status": "paid",            // paid | pending | failed
        "plan": "premium", "periodDays": 30,
        "method": "simulated",
        "createdAt": "…"
      }
    ],
    "meta": { "total": 1, "page": 1, "limit": 20, "pages": 1 }
  }
}
```

### `POST /api/v1/subscription/upgrade`

Activate (or renew) Premium. **No payment gateway in this build** — the
endpoint records a real payment document FIRST and only then flips the
plan, so a stored Premium is never backed by a missing payment:

1. Insert `transactions` doc: `type: "subscription"`, `status: "paid"`,
   `method: "simulated"`, `amount: 499`, `plan: "premium"`,
   `periodDays: 30`. If this insert fails → `500`, **nothing is granted**.
2. Set `subscriptionPlan: "premium"` and `subscriptionExpiresAt` = now+30d
   (a renewal extends any unexpired remainder instead of discarding it).

No request body. Responses:

| Situation | Result |
| --- | --- |
| free/expired account | `201` with the updated `subscription` + `paymentId` |
| already premium (effective) | `409` *"Your account is already on the Premium plan."* — written before anything is stored, so a double-click cannot buy twice |

---

## 9. Transactions

`transactions` is the money-side record of an order. There is **no general
HTTP read endpoint** — order transactions are written by the server and
queried by back-office scripts; **subscription** payments are readable via
`GET /api/v1/subscription/payments` (see §8).

One document is inserted **after** every successful order:

```jsonc
{
  "_id": "…",
  "type": "order",
  "orderId": "6b1ecb14c9c0e7b4b066267f",   // matches orders._id
  "amount": 960,                            // == order.total
  "currency": "BDT",
  "status": "pending",                      // mirrors the order status
  "item":   { "id": "…", "name": "Margherita Classica" },
  "vendor": { "id": "…", "name": "Vic Vendor", "email": "vic2@test.dev" },
  "payer":  { "id": "…", "name": "…", "email": "cara@test.dev", "role": "customer" },
  "createdAt": "…"
}
```

Design: the **order remains the source of truth**. If the transaction write
fails, the order is kept and the failure is logged
(`[orders] transaction record failed for <id>`) rather than reporting a
failed order that actually exists.

---

## 10. Status codes & errors

| Status | When |
| --- | --- |
| `200` | Read / update success |
| `201` | Resource created (menu item, order, image) |
| `400` | Validation failure — `errors` map lists every problem |
| `401` | Missing, malformed, expired or garbage token |
| `403` | Authenticated but wrong role, or not the owner |
| `404` | Unknown id, malformed id, or a hidden item (no existence leak) |
| `500` | Unexpected server error (message redacted in production) |
| `502` | Image host rejected/unreachable |
| `503` | Image upload not configured |

Representative bodies:

```jsonc
{ "success": false, "message": "Authentication required." }
{ "success": false, "message": "This endpoint requires the admin role." }
{ "success": false, "message": "You can only manage your own menu items." }
{ "success": false, "message": "Menu item not found." }
{ "success": false, "message": "Route GET /api/v1/nope not found." }   // unknown route
```

---

## 11. Business rules

### Visibility

The public catalog and the order flow share **one** filter
(`src/utils/menu.js` → `VISIBLE_MENU_FILTER`):

```
isApproved: true  AND  isActive: true  AND  status ≠ "rejected"
```

Because the filter is part of the base query rather than a client-supplied
flag, a pending, rejected or switched-off item cannot be listed, fetched by
a guest, or ordered — even by someone who knows its id.

### Approval workflow

```
vendor creates  →  pending  ──admin──▶  approved  ──admin──▶  rejected
                        ▲                   │                    │
                        └───────────────────┴────────────────────┘
                              (any status can be set again)
```

### Plan limits

| Plan | Active items |
| --- | --- |
| `free` | at most **3** |
| `premium` | unlimited |

The cap is enforced on transitions that would **increase** the active count:
`POST /api/v1/menu` and switching an item back on. Items that are already
active are grandfathered — a plan change never silently hides a menu that is
already public. Over the cap:

```jsonc
{ "success": false,
  "message": "The free plan allows 3 active menu items. Turn an existing item off or upgrade to premium to add more.",
  "errors": { "plan": ["Free plan limit: 3 active menu items."] } }
```

Plan is read from the database on every request; the token and the body are
never trusted for it. The plan used everywhere (auth middleware, menu cap,
subscription endpoints) is the **effective** plan from
`src/utils/menu.js` → `effectivePlan()`: a stored `premium` flag whose
`subscriptionExpiresAt` lies in the past behaves as `free`; a premium flag
with **no** expiry (accounts provisioned before subscriptions existed) stays
premium. The subscription endpoints report this as `plan` (effective) next to
`storedPlan` (raw flag) and `status: "active" | "free" | "expired"`.

### Ownership

`verifyVendorOrAdmin` decides *which roles* may call an endpoint; the
controller then compares `document.vendor.id` with the authenticated user
id. An admin passes both checks for any item. Failures are `403`; ids that
do not exist (or are hidden) are `404`.

### Collections

Only four business collections are used: `menu`, `orders`, `transactions`
and the Better Auth `user` / `account` / `session` collections. No
collection is created per feature.
