const { pool } = require("../config/db");

/**
 * Auto Winner Selection.
 *
 * Every AUCTION_CLOSE_CHECK_INTERVAL_SECONDS, find all products that are
 * still 'active' but whose end_time has passed, and close them: pick the
 * highest bid (if any) as the winner, mark the product 'closed', and
 * broadcast the result over Socket.IO to anyone watching that auction.
 *
 * Runs as a single scheduled sweep (rather than a per-auction setTimeout) so
 * it survives server restarts and scales cleanly with many concurrent
 * auctions - each sweep is one indexed query plus one UPDATE per expired row.
 */
function startAuctionScheduler(io) {
  const intervalSeconds = Number(process.env.AUCTION_CLOSE_CHECK_INTERVAL_SECONDS || 15);
  // node-cron needs a cron expression; for sub-minute intervals we use setInterval instead.
  const tick = () => closeExpiredAuctions(io).catch((err) => {
    console.error("[scheduler] error while closing expired auctions:", err);
  });

  console.log(`[scheduler] auction auto-close running every ${intervalSeconds}s`);
  tick(); // run once on boot so nothing sits expired-but-active after a restart
  setInterval(tick, intervalSeconds * 1000);
}

async function closeExpiredAuctions(io) {
  const [expired] = await pool.query(
    `SELECT id FROM products WHERE status = 'active' AND end_time <= NOW()`
  );

  for (const { id: productId } of expired) {
    await closeSingleAuction(productId, io);
  }
}

async function closeSingleAuction(productId, io) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock the product row so a concurrent bid can't sneak in while we close it.
    const [[product]] = await conn.query(
      `SELECT * FROM products WHERE id = ? AND status = 'active' FOR UPDATE`,
      [productId]
    );
    if (!product) {
      await conn.rollback();
      return; // already closed by another process, or doesn't exist
    }

    const [[topBid]] = await conn.query(
      `SELECT bidder_id, amount FROM bids WHERE product_id = ? ORDER BY amount DESC, created_at ASC LIMIT 1`,
      [productId]
    );

    const winnerId = topBid ? topBid.bidder_id : null;
    const winningBid = topBid ? topBid.amount : null;

    await conn.query(
      `UPDATE products SET status='closed', winner_id=?, winning_bid=?, closed_at=NOW() WHERE id=?`,
      [winnerId, winningBid, productId]
    );

    await conn.commit();

    console.log(
      `[scheduler] closed auction #${productId} - winner: ${winnerId || "none (no bids)"} amount: ${winningBid || "-"}`
    );

    if (io) {
      io.to(`product:${productId}`).emit("auctionClosed", {
        productId,
        winnerId,
        winningBid,
      });
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { startAuctionScheduler, closeExpiredAuctions, closeSingleAuction };
