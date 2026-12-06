"use strict";
/**
 * Pre-trade risk gateway — sits between ANY agent and the exchange and is
 * independent of agent logic (defence in depth: a buggy or fooled strategy
 * still cannot breach these limits).
 *
 * Hard invariants enforced on every order:
 *   I1  worst-case inventory: inv + restingBuyQty + newBuyQty <= maxInventory
 *                             inv - restingSellQty - newSellQty >= -maxInventory
 *       Inventory only changes via fills of the owner's own orders, so if
 *       this holds before every submit it holds at all times (proof sketch in
 *       SUBMISSION.md §5). Hence |inventory| <= maxInventory, always.
 *   I2  order size <= maxOrderQty, integer, > 0
 *   I3  price within +-priceBandTicks of the reference (fat-finger guard)
 *   I4  message throttle: <= maxMsgsPerStep per step
 *   I5  no self-crossing: a new passive bid is never >= own resting ask (and v.v.)
 *   I6  kill switch: once tripped, only cancels and inventory-reducing orders pass
 */
class RiskGateway {
  constructor(ex, owner, cfg = {}) {
    this.ex = ex;
    this.owner = owner;
    this.cfg = {
      maxInventory: 100,
      maxOrderQty: 25,
      priceBandTicks: 200,
      maxMsgsPerStep: 12,
      ...cfg,
    };
    this.killed = false;
    this.rejects = { inventory: 0, size: 0, band: 0, throttle: 0, selfCross: 0, killed: 0, malformed: 0 };
    this.msgsThisStep = 0;
    this.stepSeen = -1;
  }

  trip(reason) {
    if (!this.killed) {
      this.killed = true;
      this.killReason = reason;
      this.ex.cancelAll(this.owner); // pull every quote immediately
    }
  }

  /**
   * Independent loss monitor, called once per step by the venue loop with
   * the public mid. Trips the kill switch on a drawdown from peak equity
   * larger than maxDrawdownTicks (if configured).
   */
  monitor() {
    const ref = this._refPrice();
    if (ref === null || ref === undefined || this.cfg.maxDrawdownTicks === undefined) return;
    const eq = this.ex.equityTicks(this.owner, ref);
    if (this.peakEquity === undefined || eq > this.peakEquity) this.peakEquity = eq;
    if (this.peakEquity - eq > this.cfg.maxDrawdownTicks) this.trip("max_drawdown");
  }

  _resting() {
    let buy = 0;
    let sell = 0;
    let minAsk = Infinity;
    let maxBid = -Infinity;
    for (const o of this.ex.book.ordersOf(this.owner)) {
      if (o.side === "buy") {
        buy += o.qty;
        if (o.price > maxBid) maxBid = o.price;
      } else {
        sell += o.qty;
        if (o.price < minAsk) minAsk = o.price;
      }
    }
    return { buy, sell, minAsk, maxBid };
  }

  _refPrice() {
    const b = this.ex.book.bestBid();
    const a = this.ex.book.bestAsk();
    if (b !== null && a !== null) return (a + b) / 2;
    return b ?? a ?? this.ex.lastTradePrice;
  }

  /** Execute a list of agent actions. Returns { results, rejected }. */
  execute(actions) {
    if (this.ex.step !== this.stepSeen) {
      this.stepSeen = this.ex.step;
      this.msgsThisStep = 0;
    }
    const results = [];
    const rejected = [];
    if (!Array.isArray(actions)) return { results, rejected };
    for (const act of actions) {
      if (!act || typeof act !== "object") {
        this.rejects.malformed++;
        rejected.push({ act, reason: "malformed" });
        continue;
      }
      if (act.type === "cancelAll") {
        this.ex.cancelAll(this.owner);
        continue;
      }
      if (act.type === "cancel") {
        this.ex.cancel(this.owner, act.id);
        continue;
      }
      if (act.type !== "place") {
        this.rejects.malformed++;
        rejected.push({ act, reason: "malformed" });
        continue;
      }
      const reason = this._check(act);
      if (reason) {
        this.rejects[reason]++;
        rejected.push({ act, reason });
        continue;
      }
      this.msgsThisStep++;
      results.push(this.ex.submit(this.owner, { side: act.side, price: act.price, qty: act.qty, tif: act.tif || "GTC" }));
    }
    return { results, rejected };
  }

  _check(act) {
    const { side, price, qty } = act;
    if ((side !== "buy" && side !== "sell") || !Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(qty) || qty <= 0)
      return "malformed";
    if (this.msgsThisStep >= this.cfg.maxMsgsPerStep) return "throttle";
    if (qty > this.cfg.maxOrderQty) return "size";
    const inv = this.ex.position(this.owner).inventory;
    const r = this._resting();
    if (this.killed) {
      // reduce-only: the order (plus resting same-side orders) may not exceed |inv| or flip sign
      const reduces = side === "buy" ? inv < 0 && r.buy + qty <= -inv : inv > 0 && r.sell + qty <= inv;
      if (!reduces) return "killed";
    }
    if (side === "buy" && inv + r.buy + qty > this.cfg.maxInventory) return "inventory";
    if (side === "sell" && inv - r.sell - qty < -this.cfg.maxInventory) return "inventory";
    const ref = this._refPrice();
    if (ref !== null && ref !== undefined && Math.abs(price - ref) > this.cfg.priceBandTicks) return "band";
    if (act.tif !== "IOC") {
      if (side === "buy" && price >= r.minAsk) return "selfCross";
      if (side === "sell" && price <= r.maxBid) return "selfCross";
    }
    return null;
  }
}

module.exports = { RiskGateway };
