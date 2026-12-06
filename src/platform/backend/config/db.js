const mysql = require("mysql2/promise");
const path = require("path");
const fs = require("fs");
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");

require("dotenv").config();

let isSqlite = false;
let sqliteInstance = null;

// Standard MySQL Pool
const mysqlPool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "bidblitz",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
});

function sanitizeSqlForSqlite(sql) {
  let s = sql.replace(/\bFOR UPDATE\b/gi, "");
  s = s.replace(/\bNOW\(\)/gi, "CURRENT_TIMESTAMP");
  s = s.replace(/\bAUTO_INCREMENT\b/gi, "AUTOINCREMENT");
  s = s.replace(/ENGINE\s*=\s*\w+/gi, "");
  s = s.replace(/CHARACTER\s+SET\s+utf8mb4\s+COLLATE\s+utf8mb4_unicode_ci/gi, "");
  s = s.replace(/ENUM\([^)]+\)/gi, "TEXT");
  return s;
}

function querySqlite(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    const cleanSql = sanitizeSqlForSqlite(sql);
    const trimmed = cleanSql.trim();
    const isSelect = /^(SELECT|PRAGMA|EXPLAIN|SHOW)\b/i.test(trimmed);

    if (isSelect) {
      db.all(cleanSql, params, (err, rows) => {
        if (err) return reject(err);
        resolve([rows || [], []]);
      });
    } else {
      db.run(cleanSql, params, function (err) {
        if (err) return reject(err);
        resolve([{ insertId: this.lastID, affectedRows: this.changes }, []]);
      });
    }
  });
}

function initSqliteDb() {
  const dbDir = path.join(__dirname, "../db");
  if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, "bidblitz.sqlite");
  sqliteInstance = new sqlite3.Database(dbPath);

  // Initialize SQLite tables
  sqliteInstance.serialize(async () => {
    sqliteInstance.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        mobile TEXT DEFAULT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'both',
        city TEXT DEFAULT NULL,
        state TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    sqliteInstance.run(`
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seller_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other',
        description TEXT,
        image_path TEXT DEFAULT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        unit TEXT NOT NULL DEFAULT 'kg',
        base_price REAL NOT NULL,
        quality_score REAL DEFAULT NULL,
        suggested_price REAL DEFAULT NULL,
        start_time DATETIME NOT NULL,
        end_time DATETIME NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        winner_id INTEGER DEFAULT NULL,
        winning_bid REAL DEFAULT NULL,
        closed_at DATETIME DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    sqliteInstance.run(`
      CREATE TABLE IF NOT EXISTS bids (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        bidder_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Auto-seed demo users & listings if users table is empty
    sqliteInstance.get("SELECT COUNT(*) AS count FROM users", async (err, row) => {
      if (!err && row && row.count === 0) {
        console.log("[db] SQLite database empty. Auto-seeding initial demo data...");
        const passwordHash = await bcrypt.hash("password123", 10);
        sqliteInstance.run(
          "INSERT INTO users (name, username, email, password_hash, role) VALUES (?,?,?,?,?)",
          ["Asha Farmer", "asha_seller", "asha@example.com", passwordHash, "seller"]
        );
        sqliteInstance.run(
          "INSERT INTO users (name, username, email, password_hash, role) VALUES (?,?,?,?,?)",
          ["Ravi Buyer", "ravi_buyer", "ravi@example.com", passwordHash, "buyer"]
        );

        const now = new Date();
        const inHours = (h) => new Date(now.getTime() + h * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
        const fmtNow = now.toISOString().slice(0, 19).replace("T", " ");

        const products = [
          ["Alphonso Mangoes (crate)", "fruit", "Fresh golden Alphonso mangoes, 10kg crate.", "/mangoes.jpg", 10, "kg", 500, 24, 94],
          ["Basmati Rice (sack)", "grain", "Premium long-grain aged Basmati rice, 25kg sack.", "/basmati_rice.jpg", 25, "kg", 1200, 48, 91],
          ["Organic Vine Tomatoes", "vegetable", "Farm-fresh juicy organic vine tomatoes, 50kg lot.", "/tomatoes.jpg", 50, "kg", 300, 12, 88],
          ["Fresh Farm Strawberries", "fruit", "Vibrant red hand-picked strawberries, 5kg basket.", "/strawberries.jpg", 5, "kg", 450, 36, 96],
          ["Nashik Red Onions (mesh bag)", "vegetable", "Premium quality Nashik red onions, 50kg bag.", "/onions.jpg", 50, "kg", 420, 18, 89],
          ["Golden Durum Wheat (sack)", "grain", "Harvest fresh golden durum wheat, 50kg sack.", "/wheat.jpg", 50, "kg", 950, 30, 92],
          ["Green Peas (crate)", "vegetable", "Farm-fresh sweet green peas, 20kg crate.", "/green_peas.jpg", 20, "kg", 240, 14, 86],
          ["Kashmiri Red Apples (box)", "box", "Crisp juicy Kashmiri red apples, 15kg box.", "/apples.jpg", 15, "kg", 680, 40, 95],
          ["Nagpur Mandarin Oranges", "fruit", "Juicy fresh Nagpur mandarin oranges, 20kg crate.", "/oranges.jpg", 20, "kg", 520, 28, 90],
          ["Organic Kabuli Chickpeas", "pulse", "Premium organic Kabuli chickpeas, 30kg sack.", "/chickpeas.jpg", 30, "kg", 1100, 52, 93],
          ["California Whole Almonds", "nut", "High grade raw California almonds, 10kg box.", "/almonds.jpg", 10, "kg", 850, 60, 97],
          ["Seedless Green Grapes", "fruit", "Sweet farm seedless green grapes, 10kg crate.", "/grapes.jpg", 10, "kg", 380, 22, 91],
        ];

        for (const p of products) {
          sqliteInstance.run(
            `INSERT INTO products (seller_id, product_name, category, description, image_path, quantity, unit, base_price, quality_score, start_time, end_time, status)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
            [p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[8], fmtNow, inHours(p[7])]
          );
        }
        console.log("[db] SQLite auto-seed finished with 12 produce lots. Demo users: asha_seller / ravi_buyer (password: password123)");
      }
    });
  });
}

// Unified interface object for pool
const pool = {
  async query(sql, params) {
    if (isSqlite) {
      return querySqlite(sqliteInstance, sql, params);
    }
    return mysqlPool.query(sql, params);
  },
  async getConnection() {
    if (isSqlite) {
      return {
        async query(sql, params) {
          return querySqlite(sqliteInstance, sql, params);
        },
        async beginTransaction() {
          await querySqlite(sqliteInstance, "BEGIN TRANSACTION");
        },
        async commit() {
          await querySqlite(sqliteInstance, "COMMIT");
        },
        async rollback() {
          await querySqlite(sqliteInstance, "ROLLBACK");
        },
        release() {},
      };
    }
    return mysqlPool.getConnection();
  },
};

async function testConnection() {
  try {
    const conn = await mysqlPool.getConnection();
    await conn.ping();
    conn.release();
    console.log("[db] MySQL connection OK");
  } catch (err) {
    console.warn("[db] MySQL connection failed (" + err.message + ").");
    console.log("[db] Switching seamlessly to SQLite database (bidblitz.sqlite)...");
    isSqlite = true;
    initSqliteDb();
    console.log("[db] SQLite connection OK");
  }
}

module.exports = { pool, testConnection };
