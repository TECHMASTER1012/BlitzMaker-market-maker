const path = require("path");
const { pool } = require("../config/db");
const { estimateImageQuality } = require("../utils/imageQuality");

// GET /api/products?status=active&category=fruit
async function listProducts(req, res) {
  try {
    const { status = "active", category } = req.query;
    const clauses = [];
    const params = [];

    if (status && status !== "all") {
      clauses.push("p.status = ?");
      params.push(status);
    }
    if (category) {
      clauses.push("p.category = ?");
      params.push(category);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";

    const [rows] = await pool.query(
      `SELECT p.*, u.username AS seller_username,
              (SELECT MAX(b.amount) FROM bids b WHERE b.product_id = p.id) AS current_high,
              (SELECT COUNT(*) FROM bids b WHERE b.product_id = p.id) AS bid_count
       FROM products p
       JOIN users u ON u.id = p.seller_id
       ${where}
       ORDER BY p.end_time ASC`,
      params
    );

    res.json({ success: true, products: rows.map(serializeProduct) });
  } catch (err) {
    console.error("[products] list error:", err);
    res.status(500).json({ success: false, message: "Could not load listings" });
  }
}

// GET /api/products/:id
async function getProduct(req, res) {
  try {
    const { id } = req.params;
    const [[product]] = await pool.query(
      `SELECT p.*, u.username AS seller_username,
              (SELECT MAX(b.amount) FROM bids b WHERE b.product_id = p.id) AS current_high,
              (SELECT COUNT(*) FROM bids b WHERE b.product_id = p.id) AS bid_count
       FROM products p JOIN users u ON u.id = p.seller_id
       WHERE p.id = ?`,
      [id]
    );
    if (!product) return res.status(404).json({ success: false, message: "Listing not found" });

    res.json({ success: true, product: serializeProduct(product) });
  } catch (err) {
    console.error("[products] get error:", err);
    res.status(500).json({ success: false, message: "Could not load listing" });
  }
}

// GET /api/products/:id/bids - full bid history, highest first
async function getProductBids(req, res) {
  try {
    const { id } = req.params;
    const [rows] = await pool.query(
      `SELECT b.id, b.amount, b.created_at, u.username AS bidder_username
       FROM bids b JOIN users u ON u.id = b.bidder_id
       WHERE b.product_id = ?
       ORDER BY b.amount DESC, b.created_at ASC`,
      [id]
    );
    res.json({ success: true, bids: rows });
  } catch (err) {
    console.error("[products] bids error:", err);
    res.status(500).json({ success: false, message: "Could not load bid history" });
  }
}

// POST /api/products  (multipart/form-data, field "image")
async function createProduct(req, res) {
  try {
    const {
      product_name,
      category,
      description,
      quantity,
      unit,
      base_price,
      start_time,
      end_time,
    } = req.body;

    if (!product_name || !base_price || !start_time || !end_time) {
      return res.status(400).json({
        success: false,
        message: "product_name, base_price, start_time and end_time are required",
      });
    }
    if (new Date(end_time) <= new Date(start_time)) {
      return res.status(400).json({ success: false, message: "end_time must be after start_time" });
    }

    const validCategory = ["fruit", "vegetable", "grain", "nut", "pulse", "other"].includes(category)
      ? category
      : "other";

    let defaultImage = "/bidblitz.png";
    const nameLower = (product_name || "").toLowerCase();
    if (nameLower.includes("mango")) defaultImage = "/mangoes.jpg";
    else if (nameLower.includes("rice") || nameLower.includes("basmati")) defaultImage = "/basmati_rice.jpg";
    else if (nameLower.includes("tomato")) defaultImage = "/tomatoes.jpg";
    else if (nameLower.includes("strawberr")) defaultImage = "/strawberries.jpg";
    else if (nameLower.includes("onion")) defaultImage = "/onions.jpg";
    else if (nameLower.includes("wheat")) defaultImage = "/wheat.jpg";
    else if (nameLower.includes("apple")) defaultImage = "/apples.jpg";
    else if (nameLower.includes("orange")) defaultImage = "/oranges.jpg";
    else if (nameLower.includes("chickpea") || nameLower.includes("kabuli")) defaultImage = "/chickpeas.jpg";
    else if (nameLower.includes("pea")) defaultImage = "/green_peas.jpg";
    else if (nameLower.includes("almond")) defaultImage = "/almonds.jpg";
    else if (nameLower.includes("grape")) defaultImage = "/grapes.jpg";
    else if (validCategory === "fruit") defaultImage = "/mangoes.jpg";
    else if (validCategory === "grain") defaultImage = "/basmati_rice.jpg";
    else if (validCategory === "vegetable") defaultImage = "/tomatoes.jpg";
    else if (validCategory === "nut") defaultImage = "/almonds.jpg";
    else if (validCategory === "pulse") defaultImage = "/chickpeas.jpg";

    const image_path = req.file ? `/uploads/${req.file.filename}` : defaultImage;

    let quality = null;
    if (req.file) {
      try {
        quality = await estimateImageQuality(req.file.path);
      } catch (e) {
        console.warn("[products] image quality estimation skipped:", e.message);
      }
    }

    const suggested_price = quality
      ? Math.round(Number(base_price) * quality.suggestedPriceMultiplier * 100) / 100
      : null;

    const [result] = await pool.query(
      `INSERT INTO products
        (seller_id, product_name, category, description, image_path, quantity, unit,
         base_price, quality_score, suggested_price, start_time, end_time, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'active')`,
      [
        req.user.id,
        product_name,
        validCategory,
        description || null,
        image_path,
        quantity || 1,
        unit || "kg",
        base_price,
        quality ? quality.score : null,
        suggested_price,
        start_time,
        end_time,
      ]
    );

    res.status(201).json({
      success: true,
      productId: result.insertId,
      qualityEstimate: quality,
    });
  } catch (err) {
    console.error("[products] create error:", err);
    res.status(500).json({ success: false, message: "Could not create listing" });
  }
}

// DELETE /api/products/:id  (seller can remove their own listing before it has bids)
async function deleteProduct(req, res) {
  try {
    const { id } = req.params;
    const [[product]] = await pool.query("SELECT * FROM products WHERE id = ?", [id]);
    if (!product) return res.status(404).json({ success: false, message: "Listing not found" });
    if (product.seller_id !== req.user.id) {
      return res.status(403).json({ success: false, message: "You can only delete your own listings" });
    }

    const [[{ bidCount }]] = await pool.query(
      "SELECT COUNT(*) AS bidCount FROM bids WHERE product_id = ?",
      [id]
    );
    if (bidCount > 0) {
      return res.status(409).json({ success: false, message: "Cannot delete a listing that already has bids" });
    }

    await pool.query("DELETE FROM products WHERE id = ?", [id]);
    res.json({ success: true });
  } catch (err) {
    console.error("[products] delete error:", err);
    res.status(500).json({ success: false, message: "Could not delete listing" });
  }
}

function serializeProduct(row) {
  return {
    ...row,
    current_high: row.current_high != null ? Number(row.current_high) : null,
    base_price: Number(row.base_price),
    bid_count: Number(row.bid_count || 0),
  };
}

module.exports = { listProducts, getProduct, getProductBids, createProduct, deleteProduct };
