// ---------------------------------------------------------------------------
// One-time backfill for the menu approval workflow.
//
//   node scripts/backfill-menu-status.mjs     (run from the pizzahub-server root)
//
// Adds the `status` column (pending | approved | rejected) to menu documents
// created before the column existed, deriving it from `isApproved`:
//   isApproved: true  → "approved"
//   isApproved: false → "pending"   (awaiting review — never public)
//
// Idempotent: documents that already have a `status` are left untouched, so
// re-running is always safe. `isApproved` itself is not modified, which keeps
// the public visibility filter and the order flow byte-for-byte identical.
// ---------------------------------------------------------------------------
import dotenv from "dotenv";
dotenv.config();
import { MongoClient } from "mongodb";

// Same query cleanup the server applies (drops empty options like `compressors=`).
function sanitize(url) {
  const qi = url.indexOf("?");
  if (qi === -1) return url;
  const base = url.slice(0, qi);
  const params = url
    .slice(qi + 1)
    .split("&")
    .filter((p) => {
      const eq = p.indexOf("=");
      return eq > 0 && p.slice(eq + 1).trim().length > 0;
    });
  return params.length ? `${base}?${params.join("&")}` : base;
}

const client = new MongoClient(sanitize(process.env.MONGODB_URL));
await client.connect();
const db = client.db();

try {
  const menu = db.collection("menu");

  const approved = await menu.updateMany(
    { status: { $exists: false }, isApproved: true },
    { $set: { status: "approved" } }
  );
  const pending = await menu.updateMany(
    { status: { $exists: false }, isApproved: false },
    { $set: { status: "pending" } }
  );

  const total = await menu.countDocuments();
  const withStatus = await menu.countDocuments({ status: { $exists: true } });
  const rejected = await menu.countDocuments({ status: "rejected" });

  console.log(
    `menu status backfill: approved=${approved.modifiedCount} pending=${pending.modifiedCount}`
  );
  console.log(`menu documents: total=${total} withStatus=${withStatus} rejected=${rejected}`);
} finally {
  await client.close();
}
