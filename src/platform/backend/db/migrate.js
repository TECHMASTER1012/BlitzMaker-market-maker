// Simple migration runner: connects WITHOUT selecting a database (since the
// database itself may not exist yet), then executes schema.sql statement by
// statement. Safe to re-run - every statement uses IF NOT EXISTS.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

async function migrate() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    multipleStatements: true,
  });

  const sql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

  console.log("[migrate] applying backend/db/schema.sql ...");
  try {
    await conn.query(sql);
    console.log("[migrate] done. Database and tables are ready.");
  } catch (err) {
    console.error("[migrate] failed:", err.message);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

migrate();
