"use strict";
/**
 * Quote construction — pure functions, unit-tested in isolation.
 *
 * GLFT (Guéant, Lehalle & Fernandez-Tapia 2013) asymptotic optimal quotes
 * for an inventory-averse market maker facing Poisson fills with intensity
 * A*exp(-k*delta). With q = inventory in units of the quote size:
 *
 *   c1 = (1/gamma) * ln(1 + gamma/k)
 *   c2 = sqrt( sigma^2 * gamma / (2 k A) * (1 + gamma/k)^(1 + k/gamma) )
 *   delta_bid = c1 + (2q + 1)/2 * c2
 *   delta_ask = c1 - (2q - 1)/2 * c2
 *
 * Unlike the original Avellaneda–Stoikov solution, GLFT has no terminal
 * time T, so quotes don't collapse/explode as a session deadline approaches
 * — appropriate for a continuously running venue / open-ended tournament.
 */
function glft({ q, sigma, gamma, k, A }) {
  const g = Math.max(1e-6, gamma);
  const kk = Math.max(1e-6, k);
  const AA = Math.max(1e-6, A);
  const c1 = (1 / g) * Math.log(1 + g / kk);
  // (1+x)^(1+1/x) is bounded by e*(1+x) — compute in log space for safety
  const x = g / kk;
  const pw = Math.exp((1 + 1 / x) * Math.log1p(x));
  const c2 = Math.sqrt(((sigma * sigma * g) / (2 * kk * AA)) * pw);
  return {
    c1,
    c2,
    deltaBid: c1 + ((2 * q + 1) / 2) * c2,
    deltaAsk: c1 - ((2 * q - 1) / 2) * c2,
  };
}

/**
 * Snap continuous quotes to the tick grid and enforce structural invariants:
 *  - bid < ask, with at least minSpread ticks between them
 *  - post-only safety: bid < bestAsk, ask > bestBid (never cross the book)
 *  - |price - fair| <= maxDev (no quoting absurdly far through fair value)
 * Returns null for a side that cannot be quoted safely.
 */
function snapQuotes({ bid, ask, fair, bestBid, bestAsk, minSpread = 1, maxDev = 150 }) {
  if (![bid, ask, fair].every(Number.isFinite)) return { bid: null, ask: null };
  let b = Math.floor(bid);
  let a = Math.ceil(ask);
  if (bestAsk !== null && b >= bestAsk) b = bestAsk - 1;
  if (bestBid !== null && a <= bestBid) a = bestBid + 1;
  if (a - b < minSpread) {
    const mid = (a + b) / 2;
    b = Math.floor(mid - minSpread / 2);
    a = b + minSpread;
    if (bestAsk !== null && b >= bestAsk) b = bestAsk - 1;
    if (bestBid !== null && a <= bestBid) a = bestBid + 1;
  }
  const okB = b > 0 && Math.abs(b - fair) <= maxDev && (bestAsk === null || b < bestAsk);
  const okA = a > 0 && Math.abs(a - fair) <= maxDev && (bestBid === null || a > bestBid) && (!okB || a > b);
  return { bid: okB ? b : null, ask: okA ? a : null };
}

/**
 * Diff desired quotes against resting orders: keep identical orders (retain
 * queue priority, save messages), cancel the rest, place what's missing.
 * Cancels are emitted before places so the risk gateway sees the freed capacity.
 */
function reconcile(openOrders, desired) {
  const cancels = [];
  const places = [];
  for (const side of ["buy", "sell"]) {
    const want = desired[side];
    const mine = openOrders.filter((o) => o.side === side);
    let kept = false;
    for (const o of mine) {
      if (!kept && want && o.price === want.price && o.qty === want.qty) kept = true;
      else cancels.push({ type: "cancel", id: o.id });
    }
    if (want && !kept && want.qty > 0) places.push({ type: "place", side, price: want.price, qty: want.qty, tif: want.tif || "POST_ONLY" });
  }
  return cancels.concat(places);
}

module.exports = { glft, snapQuotes, reconcile };
