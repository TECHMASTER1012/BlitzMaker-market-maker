const { pool } = require("../config/db");

/**
 * ML-Powered Bid Recommendations - MVP heuristic version.
 *
 * Real "what should I bid, and when" guidance requires a model trained on a
 * meaningful history of closed auctions. Rather than fabricate a fake model,
 * this module computes genuine descriptive statistics from the auctions
 * BidBlitz has actually recorded (grouped by category), and falls back to
 * sane category-agnostic defaults when there isn't enough history yet.
 *
 * Swap point: once there is enough labelled history (hundreds+ of closed
 * auctions per category), replace computeCategoryStats()'s SQL aggregation
 * with a call out to a trained regression/time-series model - the return
 * shape below (suggestedBidAmount, confidence, timingAdvice) is the contract
 * the frontend already expects, so no caller changes would be needed.
 */

const MIN_SAMPLE_SIZE = 5;

async function recommendBid(productId) {
  const [[product]] = await pool.query(
    `SELECT id, category, base_price, start_time, end_time, status FROM products WHERE id = ?`,
    [productId]
  );
  if (!product) return null;

  const [[{ highest }]] = await pool.query(
    `SELECT MAX(amount) AS highest FROM bids WHERE product_id = ?`,
    [productId]
  );
  const currentHigh = highest ? Number(highest) : Number(product.base_price);

  const stats = await computeCategoryStats(product.category, productId);

  // Suggested next bid: current high + a fraction of the historical average
  // winning increment for this category (defaults to 5% if no history).
  const incrementPct = stats.avgIncrementPct ?? 0.05;
  const suggestedBidAmount = round2(currentHigh * (1 + incrementPct));

  const timingAdvice = buildTimingAdvice(product, stats);

  return {
    productId,
    currentHigh: round2(currentHigh),
    suggestedBidAmount,
    suggestedIncrementPct: round2(incrementPct * 100),
    confidence: stats.sampleSize >= MIN_SAMPLE_SIZE ? "medium" : "low",
    sampleSize: stats.sampleSize,
    timingAdvice,
  };
}

async function computeCategoryStats(category, excludeProductId) {
  // Look at recently CLOSED auctions in the same category to build a
  // lightweight profile: how much bidding typically drives up the price
  // above base, and how late winning bids tend to land.
  const [rows] = await pool.query(
    `SELECT p.id, p.base_price, p.winning_bid, p.start_time, p.end_time,
            (SELECT MAX(b.created_at) FROM bids b WHERE b.product_id = p.id) AS last_bid_at
     FROM products p
     WHERE p.category = ? AND p.status = 'closed' AND p.winning_bid IS NOT NULL AND p.id != ?
     ORDER BY p.closed_at DESC
     LIMIT 100`,
    [category, excludeProductId]
  );

  if (rows.length === 0) {
    return { sampleSize: 0, avgIncrementPct: null, avgLateBidFraction: null };
  }

  let incrementSum = 0;
  let lateFractionSum = 0;
  let lateFractionCount = 0;

  for (const row of rows) {
    const base = Number(row.base_price);
    const win = Number(row.winning_bid);
    if (base > 0) incrementSum += (win - base) / base;

    if (row.last_bid_at) {
      const start = new Date(row.start_time).getTime();
      const end = new Date(row.end_time).getTime();
      const lastBid = new Date(row.last_bid_at).getTime();
      const duration = end - start;
      if (duration > 0) {
        lateFractionSum += clamp((lastBid - start) / duration, 0, 1);
        lateFractionCount += 1;
      }
    }
  }

  return {
    sampleSize: rows.length,
    avgIncrementPct: incrementSum / rows.length,
    avgLateBidFraction: lateFractionCount ? lateFractionSum / lateFractionCount : null,
  };
}

function buildTimingAdvice(product, stats) {
  const now = Date.now();
  const end = new Date(product.end_time).getTime();
  const msLeft = end - now;

  if (product.status !== "active" || msLeft <= 0) {
    return "This auction has ended.";
  }

  const hoursLeft = msLeft / 3_600_000;
  const lateFraction = stats.avgLateBidFraction;

  if (lateFraction != null && lateFraction > 0.8) {
    return `Winning bids in "${product.category}" auctions typically land in the final stretch. Consider watching closely and bidding in the last ${Math.max(
      1,
      Math.round(hoursLeft * (1 - lateFraction))
    )} hour(s).`;
  }

  if (hoursLeft <= 1) {
    return "Auction is closing soon - if you want this lot, bid now rather than waiting.";
  }

  return "No strong late-bidding pattern detected yet for this category; bidding early can discourage competing bidders, but watch for last-minute activity.";
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}
function round2(v) {
  return Math.round(v * 100) / 100;
}

module.exports = { recommendBid };
