// Optional: populates a couple of demo users and active auctions so you can
// see the app working immediately after `npm run migrate`.
// Usage: node db/seed.js
require("dotenv").config();
const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");

async function seed() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "bidblitz",
  });

  const passwordHash = await bcrypt.hash("password123", 10);

  const users = [
    ["Asha Farmer", "asha_seller", "asha@example.com", "seller"],
    ["Ravi Buyer", "ravi_buyer", "ravi@example.com", "buyer"],
  ];

  const userIds = {};
  for (const [name, username, email, role] of users) {
    const [existing] = await conn.query("SELECT id FROM users WHERE username=?", [username]);
    if (existing.length) {
      userIds[username] = existing[0].id;
      continue;
    }
    const [result] = await conn.query(
      `INSERT INTO users (name, username, email, password_hash, role) VALUES (?,?,?,?,?)`,
      [name, username, email, passwordHash, role]
    );
    userIds[username] = result.insertId;
  }

  const sellerId = userIds["asha_seller"];
  const now = new Date();
  const inHours = (h) => new Date(now.getTime() + h * 3600 * 1000);
  const fmt = (d) => d.toISOString().slice(0, 19).replace("T", " ");

  const products = [
    ["Alphonso Mangoes (crate)", "fruit", "Fresh golden Alphonso mangoes, 10kg crate.", "/mangoes.jpg", 10, "kg", 500, 24, 94],
    ["Basmati Rice (sack)", "grain", "Premium long-grain aged Basmati rice, 25kg sack.", "/basmati_rice.jpg", 25, "kg", 1200, 48, 91],
    ["Organic Vine Tomatoes", "vegetable", "Farm-fresh juicy organic vine tomatoes, 50kg lot.", "/tomatoes.jpg", 50, "kg", 300, 12, 88],
    ["Fresh Farm Strawberries", "fruit", "Vibrant red hand-picked strawberries, 5kg basket.", "/strawberries.jpg", 5, "kg", 450, 36, 96],
    ["Nashik Red Onions (mesh bag)", "vegetable", "Premium quality Nashik red onions, 50kg bag.", "/onions.jpg", 50, "kg", 420, 18, 89],
    ["Golden Durum Wheat (sack)", "grain", "Harvest fresh golden durum wheat, 50kg sack.", "/wheat.jpg", 50, "kg", 950, 30, 92],
    ["Green Peas (crate)", "vegetable", "Farm-fresh sweet green peas, 20kg crate.", "/green_peas.jpg", 20, "kg", 240, 14, 86],
    ["Kashmiri Red Apples (box)", "fruit", "Crisp juicy Kashmiri red apples, 15kg box.", "/apples.jpg", 15, "kg", 680, 40, 95],
    ["Nagpur Mandarin Oranges", "fruit", "Juicy fresh Nagpur mandarin oranges, 20kg crate.", "/oranges.jpg", 20, "kg", 520, 28, 90],
    ["Organic Kabuli Chickpeas", "pulse", "Premium organic Kabuli chickpeas, 30kg sack.", "/chickpeas.jpg", 30, "kg", 1100, 52, 93],
    ["California Whole Almonds", "nut", "High grade raw California almonds, 10kg box.", "/almonds.jpg", 10, "kg", 850, 60, 97],
    ["Seedless Green Grapes", "fruit", "Sweet farm seedless green grapes, 10kg crate.", "/grapes.jpg", 10, "kg", 380, 22, 91],
  ];

  for (const p of products) {
    const [existing] = await conn.query("SELECT id FROM products WHERE product_name=?", [p[0]]);
    if (existing.length) continue;
    await conn.query(
      `INSERT INTO products
       (seller_id, product_name, category, description, image_path, quantity, unit, base_price, quality_score, start_time, end_time, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'active')`,
      [sellerId, p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[8], fmt(now), fmt(inHours(p[7]))]
    );
  }

  console.log("[seed] demo users: asha_seller / ravi_buyer  (password: password123)");
  console.log("[seed] done.");
  await conn.end();
}

seed().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
