const { pool } = require("../config/db");

/**
 * POST /api/products/:id/bids
 * body: { amount }
 *
 * This is the heart of "Bid Validation" + "Concurrent Auction Handling":
 * we lock the product row with SELECT ... FOR UPDATE inside a transaction,
 * so if two buyers bid on the same auction at the same instant, the second
 * transaction blocks until the first commits, then re-reads the fresh
 * highest bid and correctly rejects a now-stale amount. Every other active
 * auction is completely unaffected, since the lock is per product row.
 */
function placeBid(io) {
  return async function (req, res) {
    const productId = Number(req.params.id);
    const amount = Number(req.body.amount);
    const bidderId = req.user.id;

    if (!amount || amount <= 0) {
      return res.status(400).json({ success: false, message: "Bid amount must be a positive number" });
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[product]] = await conn.query(
        `SELECT * FROM products WHERE id = ? FOR UPDATE`,
        [productId]
      );

      if (!product) {
        await conn.rollback();
        return res.status(404).json({ success: false, message: "Listing not found" });
      }
      if (product.seller_id === bidderId) {
        await conn.rollback();
        return res.status(403).json({ success: false, message: "You cannot bid on your own listing" });
      }
      if (product.status !== "active") {
        await conn.rollback();
        return res.status(409).json({ success: false, message: "This auction is not active" });
      }
      if (new Date(product.end_time) <= new Date()) {
        // Auction has expired but the scheduler hasn't swept it yet - reject
        // the bid now rather than accepting a bid after time has run out.
        await conn.rollback();
        return res.status(409).json({ success: false, message: "This auction has already ended" });
      }

      const [[{ highest }]] = await conn.query(
        `SELECT MAX(amount) AS highest FROM bids WHERE product_id = ? FOR UPDATE`,
        [productId]
      );
      const currentFloor = highest != null ? Number(highest) : Number(product.base_price);

      if (highest != null && amount <= currentFloor) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          message: `Bid must be higher than the current highest bid (${currentFloor})`,
          currentHigh: currentFloor,
        });
      }
      if (highest == null && amount < Number(product.base_price)) {
        await conn.rollback();
        return res.status(409).json({
          success: false,
          message: `Bid must be at least the base price (${product.base_price})`,
          currentHigh: Number(product.base_price),
        });
      }

      const [result] = await conn.query(
        `INSERT INTO bids (product_id, bidder_id, amount) VALUES (?,?,?)`,
        [productId, bidderId, amount]
      );

      await conn.commit();

      const payload = {
        productId,
        bidId: result.insertId,
        amount,
        bidderUsername: req.user.username,
        createdAt: new Date().toISOString(),
      };

      // Real-Time Bidding: push the new highest bid to everyone watching this auction.
      if (io) io.to(`product:${productId}`).emit("newBid", payload);

      res.status(201).json({ success: true, bid: payload });
    } catch (err) {
      await conn.rollback();
      console.error("[bids] placeBid error:", err);
      res.status(500).json({ success: false, message: "Could not place bid" });
    } finally {
      conn.release();
    }
  };
}

module.exports = { placeBid };
