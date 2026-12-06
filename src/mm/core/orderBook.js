"use strict";
/**
 * Price-time priority limit order book.
 *
 * - Prices are integer ticks, quantities are integer lots. No floats ever
 *   touch matching, so there is no rounding drift and fills are exact.
 * - Each side keeps a sorted array of price levels (best first) plus a Map
 *   price -> Level for O(1) level lookup. Levels hold a FIFO array of orders.
 *   Insert of a new level is O(log L) search + O(L) splice; L (distinct live
 *   levels) is small (tens) in this venue, so this beats a tree in practice.
 * - Self-trade prevention: "cancel resting" — if an incoming order would
 *   match the same owner's resting order, the resting order is cancelled and
 *   matching continues. A participant can therefore never trade with itself.
 *
 * Supported time-in-force: GTC (rest remainder), IOC (cancel remainder),
 * POST_ONLY (reject if it would cross on arrival).
 */

const SIDES = new Set(["buy", "sell"]);
const TIFS = new Set(["GTC", "IOC", "POST_ONLY"]);

class Level {
  constructor(price) {
    this.price = price;
    this.orders = [];
    this.qty = 0;
  }
}

class OrderBook {
  constructor() {
    this.bids = { prices: [], levels: new Map() }; // prices sorted desc
    this.asks = { prices: [], levels: new Map() }; // prices sorted asc
    this.orders = new Map(); // id -> order (resting only)
    this.nextId = 1;
    this.seq = 0;
  }

  static validate(o) {
    if (!SIDES.has(o.side)) throw new RangeError(`bad side ${o.side}`);
    if (!Number.isSafeInteger(o.price) || o.price <= 0) throw new RangeError(`bad price ${o.price}`);
    if (!Number.isSafeInteger(o.qty) || o.qty <= 0) throw new RangeError(`bad qty ${o.qty}`);
    if (o.tif !== undefined && !TIFS.has(o.tif)) throw new RangeError(`bad tif ${o.tif}`);
    if (o.owner === undefined || o.owner === null) throw new RangeError("owner required");
  }

  bestBid() {
    return this.bids.prices.length ? this.bids.prices[0] : null;
  }
  bestAsk() {
    return this.asks.prices.length ? this.asks.prices[0] : null;
  }
  bestBidQty() {
    const p = this.bestBid();
    return p === null ? 0 : this.bids.levels.get(p).qty;
  }
  bestAskQty() {
    const p = this.bestAsk();
    return p === null ? 0 : this.asks.levels.get(p).qty;
  }

  /**
   * Submit an order. Returns { order, fills, rested, rejected, stpCancelled }.
   * fills: [{ price, qty, makerId, makerOwner, takerOwner, aggressor }]
   */
  submit(input) {
    OrderBook.validate(input);
    const tif = input.tif || "GTC";
    const order = {
      id: this.nextId++,
      owner: input.owner,
      side: input.side,
      price: input.price,
      qty: input.qty,
      origQty: input.qty,
      tif,
      seq: ++this.seq,
    };
    const fills = [];
    const stpCancelled = [];

    if (tif === "POST_ONLY" && this._wouldCross(order)) {
      return { order, fills, rested: false, rejected: "post_only_would_cross", stpCancelled };
    }

    const opp = order.side === "buy" ? this.asks : this.bids;
    while (order.qty > 0 && opp.prices.length) {
      const bestPrice = opp.prices[0];
      const crosses = order.side === "buy" ? bestPrice <= order.price : bestPrice >= order.price;
      if (!crosses) break;
      const level = opp.levels.get(bestPrice);
      while (order.qty > 0 && level.orders.length) {
        const maker = level.orders[0];
        if (maker.owner === order.owner) {
          // self-trade prevention: cancel the resting order
          this._removeHead(opp, level);
          stpCancelled.push(maker.id);
          continue;
        }
        const q = Math.min(order.qty, maker.qty);
        maker.qty -= q;
        order.qty -= q;
        level.qty -= q;
        fills.push({
          price: bestPrice,
          qty: q,
          makerId: maker.id,
          makerOwner: maker.owner,
          makerSide: maker.side,
          takerId: order.id,
          takerOwner: order.owner,
          aggressor: order.side,
        });
        if (maker.qty === 0) this._removeHead(opp, level);
      }
      if (level.orders.length === 0) this._dropLevel(opp, bestPrice);
    }

    let rested = false;
    if (order.qty > 0 && tif !== "IOC") {
      this._rest(order);
      rested = true;
    }
    return { order, fills, rested, rejected: null, stpCancelled };
  }

  cancel(id, owner) {
    const o = this.orders.get(id);
    if (!o) return false;
    if (owner !== undefined && o.owner !== owner) return false;
    const book = o.side === "buy" ? this.bids : this.asks;
    const level = book.levels.get(o.price);
    const idx = level.orders.indexOf(o);
    level.orders.splice(idx, 1);
    level.qty -= o.qty;
    this.orders.delete(id);
    if (level.orders.length === 0) this._dropLevel(book, o.price);
    return true;
  }

  cancelAllFor(owner) {
    const ids = [];
    for (const [id, o] of this.orders) if (o.owner === owner) ids.push(id);
    for (const id of ids) this.cancel(id, owner);
    return ids.length;
  }

  ordersOf(owner) {
    const out = [];
    for (const o of this.orders.values()) if (o.owner === owner) out.push(o);
    return out;
  }

  /** Aggregated depth: { bids: [[price, qty]...], asks: [[price, qty]...] } best first. */
  depth(n = 5) {
    const take = (book) => book.prices.slice(0, n).map((p) => [p, book.levels.get(p).qty]);
    return { bids: take(this.bids), asks: take(this.asks) };
  }

  _wouldCross(o) {
    if (o.side === "buy") return this.bestAsk() !== null && this.bestAsk() <= o.price;
    return this.bestBid() !== null && this.bestBid() >= o.price;
  }

  _rest(order) {
    const book = order.side === "buy" ? this.bids : this.asks;
    let level = book.levels.get(order.price);
    if (!level) {
      level = new Level(order.price);
      book.levels.set(order.price, level);
      // binary search insert position
      const desc = order.side === "buy";
      let lo = 0;
      let hi = book.prices.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const better = desc ? book.prices[mid] > order.price : book.prices[mid] < order.price;
        if (better) lo = mid + 1;
        else hi = mid;
      }
      book.prices.splice(lo, 0, order.price);
    }
    level.orders.push(order);
    level.qty += order.qty;
    this.orders.set(order.id, order);
  }

  _removeHead(book, level) {
    const o = level.orders.shift();
    level.qty -= o.qty;
    this.orders.delete(o.id);
  }

  _dropLevel(book, price) {
    book.levels.delete(price);
    const idx = book.prices.indexOf(price);
    if (idx >= 0) book.prices.splice(idx, 1);
  }

  /** Structural self-check used by the invariant test-suite. Throws on violation. */
  assertConsistent() {
    const bb = this.bestBid();
    const ba = this.bestAsk();
    if (bb !== null && ba !== null && bb >= ba) throw new Error(`crossed book ${bb} >= ${ba}`);
    let count = 0;
    for (const [side, book, cmp] of [
      ["buy", this.bids, (a, b) => a > b],
      ["sell", this.asks, (a, b) => a < b],
    ]) {
      for (let i = 1; i < book.prices.length; i++) {
        if (!cmp(book.prices[i - 1], book.prices[i])) throw new Error(`${side} levels unsorted`);
      }
      if (book.prices.length !== book.levels.size) throw new Error(`${side} level index mismatch`);
      for (const p of book.prices) {
        const lvl = book.levels.get(p);
        if (!lvl || lvl.orders.length === 0) throw new Error(`empty level ${p}`);
        let sum = 0;
        let lastSeq = -1;
        for (const o of lvl.orders) {
          if (o.qty <= 0) throw new Error("non-positive resting qty");
          if (o.side !== side || o.price !== p) throw new Error("order on wrong level");
          if (o.seq <= lastSeq) throw new Error("FIFO order violated");
          lastSeq = o.seq;
          sum += o.qty;
          count += 1;
        }
        if (sum !== lvl.qty) throw new Error(`level qty mismatch at ${p}`);
      }
    }
    if (count !== this.orders.size) throw new Error("order index mismatch");
  }
}

module.exports = { OrderBook };
