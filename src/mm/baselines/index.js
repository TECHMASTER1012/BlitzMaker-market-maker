"use strict";
/**
 * Baseline market makers used as controls in the benchmark. They go
 * through the same RiskGateway, so differences in results come from the
 * quoting logic, not from looser risk limits.
 */
const { VolatilityEstimator } = require("../agent/volatility");
const { snapQuotes, reconcile } = require("../agent/quoting");

function bestOf(obs) {
  const b = obs.bids.length ? obs.bids[0][0] : null;
  const a = obs.asks.length ? obs.asks[0][0] : null;
  return { b, a, mid: b !== null && a !== null ? (a + b) / 2 : null };
}

/** Symmetric fixed spread around the mid. No skew, no toxicity awareness. */
class NaiveMM {
  constructor(ctx = {}, { half = 3, size = 10 } = {}) {
    this.half = half;
    this.size = size;
    this.maxInv = ctx.maxInventory ?? 100;
    this.lastMid = null;
  }
  name() {
    return "NaiveSymmetric";
  }
  onTick(obs) {
    const { b, a, mid } = bestOf(obs);
    if (mid !== null) this.lastMid = mid;
    if (this.lastMid === null) return [];
    const inv = obs.position.inventory;
    const s = snapQuotes({ bid: this.lastMid - this.half, ask: this.lastMid + this.half, fair: this.lastMid, bestBid: b, bestAsk: a });
    return reconcile(obs.openOrders, {
      buy: s.bid !== null && inv + this.size <= this.maxInv ? { price: s.bid, qty: this.size } : null,
      sell: s.ask !== null && inv - this.size >= -this.maxInv ? { price: s.ask, qty: this.size } : null,
    });
  }
}

/**
 * Classic Avellaneda–Stoikov (2008), finite horizon T, mid as reference.
 *   r      = s - q * gamma * sigma^2 * (T - t)
 *   spread = gamma * sigma^2 * (T - t) + (2/gamma) ln(1 + gamma/k)
 * Fixed k, EWMA sigma. Inventory-aware but blind to toxicity & spoofing.
 */
class AvellanedaStoikovMM {
  constructor(ctx = {}, { gamma = 0.05, k = 0.35, horizon = 50, size = 10, quoteUnit = 10 } = {}) {
    Object.assign(this, { gamma, k, horizon, size, quoteUnit });
    this.maxInv = ctx.maxInventory ?? 100;
    this.vol = new VolatilityEstimator();
    this.prevMid = null;
    this.t0 = null;
  }
  name() {
    return "AvellanedaStoikov";
  }
  onTick(obs) {
    const { b, a, mid } = bestOf(obs);
    if (this.t0 === null) this.t0 = obs.step;
    if (mid !== null && this.prevMid !== null) this.vol.update(mid - this.prevMid);
    if (mid !== null) this.prevMid = mid;
    if (this.prevMid === null) return [];
    const s = this.prevMid;
    const sig2 = this.vol.sigma() ** 2;
    // time-to-go in steps on a rolling `horizon`-step session (AS needs a terminal T;
    // using the full episode length would give spreads of hundreds of ticks)
    const tau = Math.max(1, this.horizon - ((obs.step - this.t0) % this.horizon));
    const q = obs.position.inventory / this.quoteUnit;
    const r = s - q * this.gamma * sig2 * tau;
    const spread = this.gamma * sig2 * tau + (2 / this.gamma) * Math.log(1 + this.gamma / this.k);
    const inv = obs.position.inventory;
    const sq = snapQuotes({ bid: r - spread / 2, ask: r + spread / 2, fair: s, bestBid: b, bestAsk: a });
    return reconcile(obs.openOrders, {
      buy: sq.bid !== null && inv + this.size <= this.maxInv ? { price: sq.bid, qty: this.size } : null,
      sell: sq.ask !== null && inv - this.size >= -this.maxInv ? { price: sq.ask, qty: this.size } : null,
    });
  }
}

module.exports = { NaiveMM, AvellanedaStoikovMM };
