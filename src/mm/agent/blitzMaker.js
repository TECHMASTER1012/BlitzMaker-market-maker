"use strict";
const { VolatilityEstimator } = require("./volatility");
const { FairValueFilter } = require("./fairValue");
const { ToxicityModel } = require("./toxicity");
const { IntensityEstimator } = require("./intensity");
const { glft, snapQuotes, reconcile } = require("./quoting");

/**
 * BlitzMaker — the adversarially-robust market-making agent.
 *
 * Pipeline per tick (all O(depth + trades), no allocation-heavy work):
 *   observe -> strip own orders from book -> volatility & jump detection
 *   -> toxicity (VPIN, Kyle lambda, markouts, spoof) -> Kalman fair value
 *   -> flow-adjusted fair -> GLFT inventory-aware quotes
 *   -> toxicity / side-markout / jump widening -> size shading
 *   -> mode overrides (cooldown, unwind, kill) -> tick snapping -> diff vs resting.
 *
 * The agent only sees what a real participant sees: anonymous depth, the
 * public tape, its own fills and position. It never sees true value.
 */
const DEFAULTS = {
  gamma: 0.05, // inventory risk aversion
  quoteUnit: 10, // lots per GLFT inventory unit
  baseSize: 10,
  minSize: 1,
  toxWiden: 6, // ticks added at toxicity 1
  markoutWeight: 0.6, // ticks of widening per tick of adverse markout on that side
  flowGuard: 3, // extra widening (ticks) on the side opposite one-way flow
  flowDeadband: 0.3, // |flow imbalance| below this is treated as noise
  spreadScale: 1, // calibration multiplier on the GLFT base half-spread c1
  jumpRiskScale: 0.4, // size shading by expected jump loss per step (0 = off)
  hitSideJumpMult: 1.0, // extra widening on the run-over side = mult * estimated jump size
  flowWeight: 1, // weight on Kyle-lambda fair-value shift
  jumpWiden: 2.5, // sigmas of extra widening during cooldown
  cooldown: 6, // steps of defensive quoting after a jump/sweep
  sweepLots: 25, // one-sided taker volume in a step that counts as a sweep
  unwindFrac: 0.8, // fraction of max inventory that triggers unwind mode
  minSpread: 2,
  maxDev: 150,
};

class BlitzMaker {
  constructor(ctx = {}, cfg = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.maxInv = ctx.maxInventory ?? 100;
    this.vol = new VolatilityEstimator();
    this.fv = new FairValueFilter();
    this.tox = new ToxicityModel();
    this.lam = new IntensityEstimator();
    this.prevMid = null;
    this.cooldownLeft = 0;
    this.cooldownDir = 0;
    this.counters = { ticks: 0, jumps: 0, sweeps: 0, cooldownTicks: 0, unwindTicks: 0, killedTicks: 0, badInput: 0, oneSided: 0 };
    this._state = {};
  }

  name() {
    return "BlitzMaker";
  }

  static _validBook(levels) {
    return Array.isArray(levels) && levels.every((l) => Array.isArray(l) && Number.isFinite(l[0]) && Number.isFinite(l[1]) && l[1] >= 0);
  }

  onTick(obs) {
    this.counters.ticks++;
    const cfg = this.cfg;
    if (!obs || !BlitzMaker._validBook(obs.bids) || !BlitzMaker._validBook(obs.asks) || !Number.isFinite(obs.position?.inventory)) {
      this.counters.badInput++;
      return [{ type: "cancelAll" }];
    }
    const trades = Array.isArray(obs.trades) ? obs.trades.filter((t) => Number.isFinite(t.price) && t.qty > 0) : [];
    const fills = Array.isArray(obs.fills) ? obs.fills : [];
    const open = Array.isArray(obs.openOrders) ? obs.openOrders : [];
    const inv = obs.position.inventory;

    // ---- 1. others-only book (never let our own quotes feed our fair value)
    const own = new Map();
    for (const o of open) {
      const key = `${o.side}:${o.price}`;
      own.set(key, (own.get(key) || 0) + o.qty);
    }
    const strip = (levels, side) =>
      levels.map(([p, q]) => [p, q - (own.get(`${side}:${p}`) || 0)]).filter(([, q]) => q > 0);
    const oBids = strip(obs.bids, "buy");
    const oAsks = strip(obs.asks, "sell");
    const othersDepth = new Map();
    for (const [p, q] of oBids) othersDepth.set(`buy:${p}`, q);
    for (const [p, q] of oAsks) othersDepth.set(`sell:${p}`, q);
    const bestBid = oBids.length ? oBids[0][0] : null;
    const bestAsk = oAsks.length ? oAsks[0][0] : null;
    const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;

    // ---- 2. flow, volatility, jumps
    const signed = this.tox.onTrades(trades);
    this.tox.onOwnFills(fills, obs.step);
    let buyTaker = 0;
    let sellTaker = 0;
    const traded = new Set();
    for (const t of trades) {
      traded.add(t.price);
      if (t.aggressor === "buy") buyTaker += t.qty;
      else sellTaker += t.qty;
    }
    const dx = mid !== null && this.prevMid !== null ? mid - this.prevMid : NaN;
    const isJump = this.vol.update(dx);
    this.tox.updateImpact(dx, signed);
    this.tox.updateSpoof(othersDepth, traded);
    this.lam.update(trades, this.prevMid);
    const sweep = buyTaker >= cfg.sweepLots || sellTaker >= cfg.sweepLots;
    if (isJump) this.counters.jumps++;
    if (sweep) this.counters.sweeps++;
    if (isJump || sweep) {
      this.cooldownLeft = cfg.cooldown;
      // direction of the move: buyers lifting offers (or mid jumping up) => +1
      this.cooldownDir = sweep ? Math.sign(buyTaker - sellTaker) : Math.sign(dx);
    }
    if (mid !== null) this.prevMid = mid;
    const sigma = this.vol.sigma();

    // ---- 3. fair value
    const fair0 = this.fv.update({ bids: oBids, asks: oAsks, trades, sigma2: sigma * sigma, spoofScore: this.tox.spoofScore });
    if (fair0 === null) {
      this.counters.oneSided++;
      this._state = { mode: "no_reference" };
      return open.length ? [{ type: "cancelAll" }] : [];
    }
    const shiftCap = 3 * sigma + 5;
    const shift = Math.max(-shiftCap, Math.min(shiftCap, cfg.flowWeight * this.tox.kyleLambda * this.tox.flow));
    const fair = fair0 + shift;
    this.tox.resolveMarkouts(obs.step, fair);
    const tau = this.tox.score(sigma);
    const fi = this.tox.flowImbalance();

    // ---- 4. GLFT inventory-aware quotes
    const q = inv / cfg.quoteUnit;
    const g = glft({ q, sigma, gamma: cfg.gamma, k: this.lam.k, A: this.lam.A });
    const fiEx = Math.sign(fi) * Math.max(0, Math.abs(fi) - cfg.flowDeadband);
    let wB = cfg.toxWiden * tau + cfg.markoutWeight * Math.max(0, -this.tox.markout.buy) + cfg.flowGuard * Math.max(0, -fiEx);
    let wA = cfg.toxWiden * tau + cfg.markoutWeight * Math.max(0, -this.tox.markout.sell) + cfg.flowGuard * Math.max(0, fiEx);
    let mode = "normal";
    if (this.cooldownLeft > 0) {
      this.cooldownLeft--;
      this.counters.cooldownTicks++;
      mode = "cooldown";
      // Directional defence: the side being run over (asks after an up-move)
      // is pushed out by a fraction of the typical jump; the other side only
      // gets the sigma-based widening and can keep collecting flow.
      const hit = cfg.hitSideJumpMult * this.vol.jumpSize;
      wB += cfg.jumpWiden * sigma + (this.cooldownDir < 0 ? hit : 0);
      wA += cfg.jumpWiden * sigma + (this.cooldownDir > 0 ? hit : 0);
    }
    const c1Adj = (cfg.spreadScale - 1) * g.c1;
    let bidPx = fair - g.deltaBid - c1Adj - wB;
    let askPx = fair + g.deltaAsk + c1Adj + wA;

    // ---- 5. sizes
    // Jump-risk shading: a resting quote of size s loses ~ s * jumpSize to the
    // first (unwinnable) latency race on every jump, at rate jumpRate per step.
    const jumpRisk = this.vol.jumpRate * this.vol.jumpSize;
    const jrShade = cfg.jumpRiskScale > 0 ? 1 / (1 + jumpRisk / cfg.jumpRiskScale) : 1;
    let size = cfg.baseSize * (1 - 0.6 * tau) * (mode === "cooldown" ? 0.5 : 1) * jrShade;
    let bidQty = size * (inv > 0 ? Math.max(0.15, 1 - inv / this.maxInv) : 1);
    let askQty = size * (inv < 0 ? Math.max(0.15, 1 + inv / this.maxInv) : 1);
    bidQty = Math.min(Math.round(bidQty), this.maxInv - inv);
    askQty = Math.min(Math.round(askQty), this.maxInv + inv);

    // ---- 6. unwind / kill overrides
    const unwindAt = cfg.unwindFrac * this.maxInv;
    if (obs.killed) {
      mode = "killed";
      this.counters.killedTicks++;
      // reduce-only, quoted at fair to get out
      if (inv > 0) {
        bidQty = 0;
        askQty = Math.min(inv, cfg.baseSize);
        askPx = fair;
      } else if (inv < 0) {
        askQty = 0;
        bidQty = Math.min(-inv, cfg.baseSize);
        bidPx = fair;
      } else {
        bidQty = askQty = 0;
      }
    } else if (Math.abs(inv) >= unwindAt) {
      mode = "unwind";
      this.counters.unwindTicks++;
      if (inv > 0) {
        bidQty = 0;
        askPx = Math.min(askPx, Math.max(bestBid !== null ? bestBid + 1 : -Infinity, fair));
      } else {
        askQty = 0;
        bidPx = Math.max(bidPx, Math.min(bestAsk !== null ? bestAsk - 1 : Infinity, fair));
      }
    }

    const snapped = snapQuotes({ bid: bidPx, ask: askPx, fair, bestBid, bestAsk, minSpread: cfg.minSpread, maxDev: cfg.maxDev });
    const desired = {
      buy: snapped.bid !== null && bidQty >= cfg.minSize ? { price: snapped.bid, qty: bidQty } : null,
      sell: snapped.ask !== null && askQty >= cfg.minSize ? { price: snapped.ask, qty: askQty } : null,
    };
    this._state = {
      mode,
      cooldownDir: this.cooldownDir,
      fair,
      fairRaw: fair0,
      sigma,
      vpin: this.tox.vpin,
      toxicity: tau,
      flowImbalance: fi,
      kyleLambda: this.tox.kyleLambda,
      spoofScore: this.tox.spoofScore,
      markoutBuy: this.tox.markout.buy,
      markoutSell: this.tox.markout.sell,
      A: this.lam.A,
      k: this.lam.k,
      halfSpreadBase: g.c1,
      jumpRisk,
      bid: desired.buy,
      ask: desired.sell,
      inventory: inv,
    };
    return reconcile(open, desired);
  }

  state() {
    return this._state;
  }

  stats() {
    return { ...this.counters, spoofEvents: this.tox.spoofEvents, fvReopens: this.fv.reopens, A: this.lam.A, k: this.lam.k };
  }
}

module.exports = { BlitzMaker, DEFAULTS };
