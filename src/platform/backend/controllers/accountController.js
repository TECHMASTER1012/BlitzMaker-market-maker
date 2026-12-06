const { pool } = require("../config/db");

// GET /api/account/me
async function getMyAccount(req, res) {
  try {
    const [[user]] = await pool.query(
      `SELECT id, name, username, email, mobile, role, city, state, created_at FROM users WHERE id = ?`,
      [req.user.id]
    );
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const [myListings] = await pool.query(
      `SELECT p.*, (SELECT MAX(b.amount) FROM bids b WHERE b.product_id = p.id) AS current_high,
              (SELECT COUNT(*) FROM bids b WHERE b.product_id = p.id) AS bid_count
       FROM products p WHERE p.seller_id = ? ORDER BY p.created_at DESC`,
      [req.user.id]
    );

    const [myBids] = await pool.query(
      `SELECT p.id AS product_id, p.product_name, p.image_path, p.status, p.end_time,
              MAX(b.amount) AS my_highest_bid,
              (SELECT MAX(b2.amount) FROM bids b2 WHERE b2.product_id = p.id) AS current_high,
              p.winner_id = ? AS i_won
       FROM bids b
       JOIN products p ON p.id = b.product_id
       WHERE b.bidder_id = ?
       GROUP BY p.id
       ORDER BY p.end_time DESC`,
      [req.user.id, req.user.id]
    );

    res.json({
      success: true,
      user,
      myListings: myListings.map((p) => ({
        ...p,
        current_high: p.current_high != null ? Number(p.current_high) : null,
      })),
      myBids: myBids.map((b) => ({
        ...b,
        my_highest_bid: Number(b.my_highest_bid),
        current_high: b.current_high != null ? Number(b.current_high) : null,
        i_won: Boolean(b.i_won),
      })),
    });
  } catch (err) {
    console.error("[account] getMyAccount error:", err);
    res.status(500).json({ success: false, message: "Could not load account" });
  }
}

module.exports = { getMyAccount };
