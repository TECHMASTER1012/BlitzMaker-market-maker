const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { pool } = require("../config/db");

function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

async function register(req, res) {
  try {
    const { name, username, email, password, mobile, role, city, state } = req.body;

    if (!name || !username || !email || !password) {
      return res.status(400).json({ success: false, message: "name, username, email and password are required" });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters" });
    }

    const [existing] = await pool.query(
      "SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1",
      [username, email]
    );
    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: "Username or email already in use" });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const safeRole = ["buyer", "seller", "both"].includes(role) ? role : "both";

    const [result] = await pool.query(
      `INSERT INTO users (name, username, email, mobile, password_hash, role, city, state)
       VALUES (?,?,?,?,?,?,?,?)`,
      [name, username, email, mobile || null, password_hash, safeRole, city || null, state || null]
    );

    const user = { id: result.insertId, username, role: safeRole, name };
    const token = signToken(user);

    res.status(201).json({ success: true, token, user });
  } catch (err) {
    console.error("[auth] register error:", err);
    res.status(500).json({ success: false, message: "Server error during registration" });
  }
}

async function login(req, res) {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: "username and password are required" });
    }

    const [rows] = await pool.query(
      "SELECT id, name, username, password_hash, role FROM users WHERE username = ? LIMIT 1",
      [username]
    );
    if (rows.length === 0) {
      return res.status(401).json({ success: false, message: "Invalid username or password" });
    }

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ success: false, message: "Invalid username or password" });
    }

    const token = signToken(user);
    res.json({
      success: true,
      token,
      user: { id: user.id, name: user.name, username: user.username, role: user.role },
    });
  } catch (err) {
    console.error("[auth] login error:", err);
    res.status(500).json({ success: false, message: "Server error during login" });
  }
}

module.exports = { register, login };
