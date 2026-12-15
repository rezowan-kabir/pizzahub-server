// ---------------------------------------------------------------------------
// Idempotent menu seed for the `pizzahub` database.
//
//   node scripts/seed-menu.mjs     (run from the pizzahub-server root)
//
// Upserts every item by name, so re-running updates in place instead of
// duplicating. Two deliberately hidden items are included (one unapproved,
// one inactive) to prove the API never surfaces them.
//
// Images are real photographs served from the Unsplash CDN — each URL was
// downloaded and visually verified before being added here (the temp
// verification set rejected several non-pizza photos: pasta, churros, fish…).
// Vendors are resolved from the REAL Better Auth accounts in the database
// so ordering rules (vendor can't order their own item) can be tested.
// ---------------------------------------------------------------------------
import dotenv from "dotenv";
dotenv.config(); // reads .env from the server root — run the script from there
import { MongoClient } from "mongodb";

const VENDOR_EMAILS = {
  vic2: "vic2@test.dev",
  vfinal: "vfinal@test.dev",
};

// Extra vendor profile fields not stored by Better Auth.
const VENDOR_PROFILES = {
  vic2: { phone: "+880 1712-340401", since: "2024-02-10" },
  vfinal: { phone: "+880 1812-760912", since: "2023-11-05" },
};

const img = (id) => `https://images.unsplash.com/${id}?w=1400&q=75&fm=jpg`;

// Verified photo ids (see header comment).
const P = {
  meatSliced: img("photo-1513104890138-7c749659a591"),
  margheritaPan: img("photo-1574071318508-1cdbab80d002"),
  darkCloseup: img("photo-1571997478779-2adcbbe9ab2f"),
  whiteGreens: img("photo-1593560708920-61dd98c46a4e"),
  orangeSausage: img("photo-1604382354936-07c5d9983bd3"),
  tomatoSlices: img("photo-1590947132387-155cc02f3212"),
  arugulaBlue: img("photo-1528137871618-79d2761e3fd5"),
  olivesEgg: img("photo-1571066811602-716837d681de"),
  chorizoBasil: img("photo-1585238342024-78d387f4a707"),
  pepBox: img("photo-1534308983496-4fabb1a015ee"),
  pepPull: img("photo-1541745537411-b8046dc6d66c"),
  boardTop: img("photo-1594007654729-407eedc4be65"),
  margheritaBoard: img("photo-1598023696416-0193a0bcd302"),
  pepWood: img("photo-1566843972142-a7fcb70de55a"),
  handPep: img("photo-1601924582970-9238bcb495d9"),
  pepHamTop: img("photo-1628840042765-356cda07504e"),
  bbqChicken: img("photo-1565299624946-b28f40a0ae38"),
  pepSlice: img("photo-1555072956-7758afb20e8f"),
  whiteSlices: img("photo-1544982503-9f984c14501a"),
  cheesePull: img("photo-1520201163981-8cc95007dd2a"),
  margheritaBlue: img("photo-1585828922344-85c9daa264b0"),
  woodOven: img("photo-1589187151053-5ec8818e661b"),
  whiteWine: img("photo-1618164436241-4473940d1f5c"),
  margheritaBlue2: img("photo-1552539618-7eec9b4d1796"),
  cheesePull2: img("photo-1571407970349-bc81e7e96d47"),
};

const ITEMS = [
  {
    name: "Margherita Classica",
    category: "Classic",
    price: 480,
    location: "Dhanmondi",
    vendorKey: "vic2",
    featured: true,
    prepTimeMinutes: 18,
    shortDescription:
      "San Marzano tomato, fior di latte and fresh basil on our 48-hour dough.",
    description:
      "The one we judge every other pizza by. Slow-fermented dough topped with sweet San Marzano tomato, milky fior di latte and hand-torn basil, finished with cold-pressed olive oil straight from the oven.",
    ingredients: [
      "48-hour dough",
      "San Marzano tomato",
      "Fior di latte",
      "Fresh basil",
      "Olive oil",
      "Sea salt",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.margheritaPan, P.margheritaBoard, P.margheritaBlue],
  },
  {
    name: "Pepperoni Firehouse",
    category: "Meat",
    price: 620,
    location: "Gulshan",
    vendorKey: "vic2",
    featured: true,
    prepTimeMinutes: 20,
    shortDescription:
      "Cup-and-char pepperoni, aged mozzarella and a touch of chilli honey.",
    description:
      "Double layers of cup-and-char pepperoni that crisp at the edges, aged mozzarella and a drizzle of chilli honey for a sweet, slow-building heat.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Aged mozzarella",
      "Cup-and-char pepperoni",
      "Chilli honey",
      "Oregano",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.pepBox, P.pepPull, P.pepSlice],
  },
  {
    name: "Garden Veggie",
    category: "Veggie",
    price: 540,
    location: "Banani",
    vendorKey: "vfinal",
    featured: true,
    prepTimeMinutes: 22,
    shortDescription:
      "Roasted peppers, mushroom, red onion and olives over tomato and mozzarella.",
    description:
      "A garden on a crust: fire-roasted peppers, chestnut mushroom, sweet red onion and Kalamata olives layered over tomato and mozzarella.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Mozzarella",
      "Roasted peppers",
      "Mushroom",
      "Red onion",
      "Kalamata olives",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.arugulaBlue, P.whiteGreens, P.cheesePull],
  },
  {
    name: "Four Cheese White",
    category: "White",
    price: 660,
    location: "Uttara",
    vendorKey: "vic2",
    featured: false,
    prepTimeMinutes: 20,
    shortDescription:
      "Mozzarella, gouda, parmesan and cream cheese with cracked black pepper.",
    description:
      "No tomato here — a creamy base of mozzarella, gouda, parmesan and cream cheese baked until blistered, finished with cracked black pepper.",
    ingredients: [
      "48-hour dough",
      "Cream base",
      "Mozzarella",
      "Gouda",
      "Parmesan",
      "Cream cheese",
      "Black pepper",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.whiteWine, P.whiteSlices, P.whiteGreens],
  },
  {
    name: "Smoky BBQ Chicken",
    category: "Signature",
    price: 690,
    location: "Mirpur",
    vendorKey: "vfinal",
    featured: true,
    prepTimeMinutes: 25,
    shortDescription:
      "Charred chicken, red onion and coriander with smoky barbecue sauce.",
    description:
      "Our signature: tandoor-charred chicken, red onion and coriander over a smoky barbecue base with a mozzarella crown.",
    ingredients: [
      "48-hour dough",
      "BBQ sauce",
      "Charred chicken",
      "Mozzarella",
      "Red onion",
      "Coriander",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.bbqChicken, P.meatSliced, P.boardTop],
  },
  {
    name: "Beef Kebab Pizza",
    category: "Signature",
    price: 720,
    location: "Bashundhara",
    vendorKey: "vic2",
    featured: true,
    prepTimeMinutes: 25,
    shortDescription:
      "Spiced beef kebab, onion and green chilli with mint yoghurt drizzle.",
    description:
      "A local favourite: hand-pressed beef kebab spiced with cumin and garam masala, onion and green chilli, finished with a cool mint yoghurt drizzle.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Spiced beef kebab",
      "Mozzarella",
      "Red onion",
      "Green chilli",
      "Mint yoghurt",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.pepHamTop, P.chorizoBasil, P.tomatoSlices],
  },
  {
    name: "Double Meat Feast",
    category: "Meat",
    price: 750,
    location: "Dhanmondi",
    vendorKey: "vfinal",
    featured: true,
    prepTimeMinutes: 28,
    shortDescription:
      "Pepperoni, beef sausage, chicken and crispy bacon — all four, one pie.",
    description:
      "For the serious appetite: pepperoni, beef sausage, roast chicken and crispy bacon over cheese and tomato, baked until the edges singe.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Mozzarella",
      "Pepperoni",
      "Beef sausage",
      "Roast chicken",
      "Bacon",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.pepWood, P.pepPull, P.handPep],
  },
  {
    name: "Mushroom Truffle White",
    category: "White",
    price: 780,
    location: "Gulshan",
    vendorKey: "vfinal",
    featured: false,
    prepTimeMinutes: 24,
    shortDescription: "Wild mushroom, garlic cream and a whisper of truffle oil.",
    description:
      "Earthy wild mushrooms over garlic cream and mozzarella, finished with a whisper of truffle oil and thyme after the bake.",
    ingredients: [
      "48-hour dough",
      "Garlic cream",
      "Wild mushroom",
      "Mozzarella",
      "Truffle oil",
      "Thyme",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.whiteSlices, P.whiteWine, P.darkCloseup],
  },
  {
    name: "Spicy Jalapeño Veggie",
    category: "Veggie",
    price: 520,
    location: "Mirpur",
    vendorKey: "vic2",
    featured: false,
    prepTimeMinutes: 20,
    shortDescription:
      "Jalapeño, sweetcorn, peppers and onion for a fresh, fiery bite.",
    description:
      "Fresh jalapeño, sweetcorn, peppers and red onion over tomato and mozzarella — bright, crunchy and properly fiery.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Mozzarella",
      "Jalapeño",
      "Sweetcorn",
      "Red onion",
      "Peppers",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.cheesePull, P.tomatoSlices, P.arugulaBlue],
  },
  {
    name: "Napoli Anchovy",
    category: "Classic",
    price: 580,
    location: "Banani",
    vendorKey: "vfinal",
    featured: false,
    prepTimeMinutes: 20,
    shortDescription:
      "Salt-cured anchovy, capers, olives and oregano — a salty classic.",
    description:
      "The old-school Neapolitan: salt-cured anchovy, capers, olives and oregano over tomato and mozzarella for lovers of the salty side.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Mozzarella",
      "Salt-cured anchovy",
      "Capers",
      "Black olives",
      "Oregano",
    ],
    allergens: ["Gluten", "Dairy", "Fish"],
    images: [P.olivesEgg, P.darkCloseup, P.boardTop],
  },
  {
    name: "Chicken Tikka Masala Pizza",
    category: "Signature",
    price: 680,
    location: "Uttara",
    vendorKey: "vic2",
    featured: true,
    prepTimeMinutes: 25,
    shortDescription:
      "Tikka chicken, onion and coriander in a mild masala cream.",
    description:
      "Dhaka on dough: tikka-spiced chicken and onion in a mild masala cream, mozzarella melted over the top and coriander scattered after the bake.",
    ingredients: [
      "48-hour dough",
      "Masala cream",
      "Tikka chicken",
      "Mozzarella",
      "Red onion",
      "Coriander",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.boardTop, P.bbqChicken, P.orangeSausage],
  },
  {
    name: "Olive & Herb Marinara",
    category: "Classic",
    price: 460,
    location: "Bashundhara",
    vendorKey: "vfinal",
    featured: false,
    prepTimeMinutes: 18,
    shortDescription:
      "Garlic tomato, oregano and olives — simple, meat-free, dependable.",
    description:
      "A meat-free classic: garlic-forward tomato sauce, black and green olives, oregano and a little mozzarella. Simple and dependable.",
    ingredients: [
      "48-hour dough",
      "Garlic tomato sauce",
      "Mozzarella",
      "Black olives",
      "Green olives",
      "Oregano",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.tomatoSlices, P.olivesEgg, P.margheritaBlue2],
  },
  {
    name: "Sausage & Pepper Feast",
    category: "Meat",
    price: 640,
    location: "Dhanmondi",
    vendorKey: "vic2",
    featured: false,
    prepTimeMinutes: 22,
    shortDescription:
      "Beef sausage, grilled peppers and onion over bubbling mozzarella.",
    description:
      "Beef sausage coins, grilled peppers and onion over tomato and mozzarella — the weekday feast that never disappoints.",
    ingredients: [
      "48-hour dough",
      "Tomato sauce",
      "Mozzarella",
      "Beef sausage",
      "Grilled peppers",
      "Red onion",
    ],
    allergens: ["Gluten", "Dairy"],
    images: [P.orangeSausage, P.pepWood, P.pepHamTop],
  },
  {
    name: "Nutella Dessert Pizza",
    category: "Dessert",
    price: 420,
    location: "Gulshan",
    vendorKey: "vfinal",
    featured: true,
    prepTimeMinutes: 15,
    shortDescription: "Warm dough, Nutella, banana and a dusting of icing sugar.",
    description:
      "Dessert first or last — your call. Warm dough spread with Nutella, layered with banana and dusted with icing sugar the moment it leaves the oven.",
    ingredients: ["48-hour dough", "Nutella", "Banana", "Icing sugar"],
    allergens: ["Gluten", "Dairy", "Nuts"],
    images: [P.cheesePull2, P.cheesePull, P.woodOven],
  },
  {
    name: "Cinnamon Sugar Dessert Pizza",
    category: "Dessert",
    price: 400,
    location: "Banani",
    vendorKey: "vic2",
    featured: false,
    prepTimeMinutes: 15,
    shortDescription:
      "Cinnamon sugar, vanilla cream and a drizzle of local honey.",
    description:
      "Our lighter sweet treat: cinnamon sugar baked into the crust, vanilla cream and a drizzle of local honey.",
    ingredients: [
      "48-hour dough",
      "Cinnamon sugar",
      "Vanilla cream",
      "Local honey",
    ],
    allergens: ["Gluten", "Dairy", "Egg"],
    images: [P.pepSlice, P.handPep, P.margheritaBlue2],
  },
  // Hidden fixtures — must NEVER appear in any menu response.
  {
    name: "Truffle Mushroom Special",
    category: "Signature",
    price: 800,
    location: "Gulshan",
    vendorKey: "vfinal",
    featured: false,
    prepTimeMinutes: 24,
    shortDescription: "Awaiting approval — preview of the winter special.",
    description: "This item has not been approved by an admin yet.",
    ingredients: ["48-hour dough"],
    allergens: ["Gluten", "Dairy"],
    images: [P.margheritaPan, P.margheritaBoard, P.margheritaBlue],
    isApproved: false,
    isActive: true,
  },
  {
    name: "Winter Berry Pizza",
    category: "Dessert",
    price: 450,
    location: "Uttara",
    vendorKey: "vic2",
    featured: false,
    prepTimeMinutes: 16,
    shortDescription: "Retired seasonal special — kept inactive.",
    description: "This item was taken off the menu.",
    ingredients: ["48-hour dough"],
    allergens: ["Gluten", "Dairy"],
    images: [P.pepBox, P.pepPull, P.pepSlice],
    isApproved: true,
    isActive: false,
  },
];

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
const db = client.db(); // database comes from the connection string

try {
  // Resolve the REAL vendor accounts so own-item ordering rules are testable.
  const users = await db
    .collection("user")
    .find({ email: { $in: Object.values(VENDOR_EMAILS) } })
    .toArray();
  const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
  const vendors = {};
  for (const [key, email] of Object.entries(VENDOR_EMAILS)) {
    const user = byEmail[email];
    if (!user) {
      throw new Error(
        `Vendor account ${email} not found — run the app once and sign up the vendor before seeding.`
      );
    }
    vendors[key] = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      ...VENDOR_PROFILES[key],
    };
  }

  const now = new Date();
  const ops = ITEMS.map((item) => {
    const { vendorKey, ...rest } = item;
    const isApproved = item.isApproved ?? true;
    const doc = {
      ...rest,
      vendor: vendors[vendorKey],
      isApproved,
      // Approval workflow: `status` is the source of truth, `isApproved` is
      // its public-visible mirror (kept in sync on every write, see
      // src/utils/menu.js). The unapproved fixture is pending review.
      status: isApproved ? "approved" : "pending",
      isActive: item.isActive ?? true,
      updatedAt: now,
    };
    return {
      updateOne: {
        filter: { name: doc.name },
        update: { $set: doc, $setOnInsert: { createdAt: now } },
        upsert: true,
      },
    };
  });

  const result = await db.collection("menu").bulkWrite(ops, { ordered: false });

  // Verification report.
  const total = await db.collection("menu").countDocuments();
  const visible = await db
    .collection("menu")
    .countDocuments({ isApproved: true, isActive: true });
  const featured = await db
    .collection("menu")
    .countDocuments({ isApproved: true, isActive: true, featured: true });
  const hidden = total - visible;
  const categories = (
    await db.collection("menu").distinct("category", { isApproved: true, isActive: true })
  ).sort();
  const locations = (
    await db.collection("menu").distinct("location", { isApproved: true, isActive: true })
  ).sort();

  console.log(`menu seed: inserted=${result.insertedCount} upserted=${result.upsertedCount} modified=${result.modifiedCount}`);
  console.log(`menu documents: total=${total} visible=${visible} hidden=${hidden} featured=${featured}`);
  console.log(`categories: ${categories.join(", ")}`);
  console.log(`locations: ${locations.join(", ")}`);
  console.log(
    `vendors: ${Object.entries(vendors)
      .map(([k, v]) => `${k}=${v.name}<${v.email}> id=${v.id}`)
      .join(" | ")}`
  );
} finally {
  await client.close();
}
