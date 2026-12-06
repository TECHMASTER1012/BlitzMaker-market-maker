"use strict";
/**
 * BidBlitz Live Exchange — continuous-trading companion to the auction floor.
 *
 * Each symbol runs the same simulated venue used by the benchmark (order
 * book + settlement + adversarial traders) with BlitzMaker as the resident
 * market maker. Logged-in BidBlitz users can trade against it through REST;
 * everyone watching gets ticks over Socket.IO (room "market:<SYMBOL>").
 *
 * Human orders go through their own RiskGateway, exactly like the agent's,
 * so a user cannot fat-finger the venue (size, band, inventory limits).
 */
const path = require("path");

// The engine lives at <repo>/src/mm. In the platform Docker image it is
// copied to /app/mm (see platform/backend/Dockerfile).
function loadEngine() {
  for (const p of [path.join(__dirname, "..", "mm"), path.join(__dirname, "..", "..", "..", "mm")]) {
    try {
      return require(p);
    } catch (e) {
      if (e.code !== "MODULE_NOT_FOUND") throw e;
    }
  }
  throw new Error("market-making engine (src/mm) not found");
}
const { buildWorld, BlitzMaker, RiskGateway, MILLI } = loadEngine();

const SYMBOLS = {
  WHEAT: { scenario: "calm_wheat", label: "Wheat (Sharbati) · per quintal" },
  ONION: { scenario: "mixed_adversarial", label: "Onion (Nashik Red) · per quintal" },
  MANGO: { scenario: "toxic_flow", label: "Mango (Alphonso) · per quintal" },
};
const AGENT = "MM";
const HISTORY = 240;
const TAPE = 40;

class SymbolMarket {
  constructor(symbol, { seed }) {
    const cfg = SYMBOLS[symbol];
    this.symbol = symbol;
    this.label = cfg.label;
    const w = buildWorld(cfg.scenario, seed);
    Object.assign(this, { ex: w.ex, fund: w.fund, traders: w.traders, sniper: w.sniper, rng: w.orderRng });
    this.tickValue = this.ex.tickValueRupees;
    this.gateway = new RiskGateway(this.ex, AGENT, { maxInventory: 100, maxOrderQty: 25, maxDrawdownTicks: 60000 });
    this.agent = new BlitzMaker({ maxInventory: 100 });
    this.userGateways = new Map();
    this.publicV = this.fund.V;
    this.step = 0;
    this.tapeBuf = [];
    this.fillBuf = [];
    this.tape = [];
    this.history = [];
    this.ex.onFill((tr) => {
      const t = { price: tr.price, qty: tr.qty, aggressor: tr.aggressor, step: tr.step };
      this.tapeBuf.push(t);
      this.tape.push({ ...t, mm: tr.makerOwner === AGENT || tr.takerOwner === AGENT, ts: Date.now() });
      if (this.tape.length > TAPE) this.tape.shift();
      if (tr.makerOwner === AGENT || tr.takerOwner === AGENT) {
        const buyer = (tr.aggressor === "buy" && tr.takerOwner === AGENT) || (tr.aggressor === "sell" && tr.makerOwner === AGENT);
        this.fillBuf.push({ side: buyer ? "buy" : "sell", price: tr.price, qty: tr.qty, step: tr.step });
      }
    });
    for (let i = 0; i < 40; i++) this.tick(false); // warm the book
  }

  userGateway(userId) {
    const owner = `user:${userId}`;
    if (!this.userGateways.has(owner)) {
      this.userGateways.set(owner, new RiskGateway(this.ex, owner, { maxInventory: 200, maxOrderQty: 50, priceBandTicks: 400, maxMsgsPerStep: 20 }));
    }
    return this.userGateways.get(owner);
  }

  tick(withAgent = true) {
    this.step++;
    this.ex.beginStep(this.step);
    this.fund.step();
    this.publicV += 0.08 * (this.fund.V - this.publicV);
    const ctx = { ex: this.ex, step: this.step, V: this.fund.V, publicV: this.publicV, lastJump: this.fund.lastJump };
    if (this.sniper) this.sniper.actFast(ctx);
    const order = this.traders.slice();
    if (withAgent) order.push("AGENT");
    this.rng.shuffle(order);
    for (const p of order) {
      if (p !== "AGENT") {
        p.act(ctx);
        continue;
      }
      const snap = this.ex.snapshot(5);
      const pos = this.ex.position(AGENT);
      let actions;
      try {
        actions = this.agent.onTick({
          step: this.step,
          bids: snap.bids,
          asks: snap.asks,
          trades: this.tapeBuf.splice(0),
          fills: this.fillBuf.splice(0),
          position: { inventory: pos.inventory, cashTicks: pos.cash / MILLI },
          openOrders: this.ex.book.ordersOf(AGENT).map((o) => ({ id: o.id, side: o.side, price: o.price, qty: o.qty })),
          killed: this.gateway.killed,
        });
      } catch {
        actions = [{ type: "cancelAll" }];
      }
      this.gateway.execute(actions);
    }
    if (!withAgent) this.tapeBuf.length = 0;
    this.gateway.monitor();
    const bb = this.ex.book.bestBid();
    const ba = this.ex.book.bestAsk();
    const st = this.agent.state() || {};
    this.history.push({
      step: this.step,
      mid: bb !== null && ba !== null ? ((bb + ba) / 2) * this.tickValue : null,
      fair: Number.isFinite(st.fair) ? st.fair * this.tickValue : null,
      trueValue: this.fund.V * this.tickValue,
    });
    if (this.history.length > HISTORY) this.history.shift();
  }

  /** Public snapshot in rupees. The hidden true value is shown only as a labelled demo overlay. */
  snapshot({ revealTruth = true } = {}) {
    const tv = this.tickValue;
    const d = this.ex.book.depth(10);
    const mine = new Map();
    for (const o of this.ex.book.ordersOf(AGENT)) mine.set(`${o.side}:${o.price}`, (mine.get(`${o.side}:${o.price}`) || 0) + o.qty);
    const lvl = (side) => ([p, q]) => ({ price: p * tv, qty: q, mmQty: mine.get(`${side}:${p}`) || 0 });
    const pos = this.ex.position(AGENT);
    const bb = this.ex.book.bestBid();
    const ba = this.ex.book.bestAsk();
    const mark = bb !== null && ba !== null ? (bb + ba) / 2 : this.ex.lastTradePrice ?? this.fund.V;
    const st = this.agent.state() || {};
    return {
      symbol: this.symbol,
      label: this.label,
      step: this.step,
      tickSize: tv,
      bids: d.bids.map(lvl("buy")),
      asks: d.asks.map(lvl("sell")),
      lastPrice: this.ex.lastTradePrice !== null ? this.ex.lastTradePrice * tv : null,
      tape: this.tape.slice(-20).reverse().map((t) => ({ ...t, price: t.price * tv })),
      history: this.history.map((h) => (revealTruth ? h : { ...h, trueValue: null })),
      agent: {
        mode: this.gateway.killed ? "killed" : st.mode || "warming_up",
        fair: Number.isFinite(st.fair) ? st.fair * tv : null,
        sigma: Number.isFinite(st.sigma) ? st.sigma * tv : null,
        vpin: st.vpin ?? null,
        toxicity: st.toxicity ?? null,
        spoofScore: st.spoofScore ?? null,
        kyleLambda: st.kyleLambda ?? null,
        flowImbalance: st.flowImbalance ?? null,
        markoutBuy: Number.isFinite(st.markoutBuy) ? st.markoutBuy * tv : null,
        markoutSell: Number.isFinite(st.markoutSell) ? st.markoutSell * tv : null,
        bid: st.bid ? { price: st.bid.price * tv, qty: st.bid.qty } : null,
        ask: st.ask ? { price: st.ask.price * tv, qty: st.ask.qty } : null,
        inventory: pos.inventory,
        maxInventory: this.gateway.cfg.maxInventory,
        pnl: this.ex.equityTicks(AGENT, mark) * tv,
        volume: pos.volume,
        stats: this.agent.stats(),
      },
      trueValue: revealTruth ? this.fund.V * tv : null,
    };
  }

  userView(userId) {
    const owner = `user:${userId}`;
    const pos = this.ex.position(owner);
    const bb = this.ex.book.bestBid();
    const ba = this.ex.book.bestAsk();
    const mark = bb !== null && ba !== null ? (bb + ba) / 2 : this.fund.V;
    return {
      inventory: pos.inventory,
      pnl: this.ex.equityTicks(owner, mark) * this.tickValue,
      openOrders: this.ex.book.ordersOf(owner).map((o) => ({ id: o.id, side: o.side, price: o.price * this.tickValue, qty: o.qty })),
    };
  }
}

class LiveMarket {
  constructor({ io, intervalMs = 400, seed = Date.now() % 100000 } = {}) {
    this.io = io;
    this.intervalMs = intervalMs;
    this.markets = {};
    Object.keys(SYMBOLS).forEach((s, i) => (this.markets[s] = new SymbolMarket(s, { seed: seed + i * 7919 })));
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      for (const m of Object.values(this.markets)) {
        m.tick();
        if (this.io) this.io.to(`market:${m.symbol}`).emit("market:tick", m.snapshot());
      }
    }, this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  get(symbol) {
    return this.markets[String(symbol || "").toUpperCase()] || null;
  }

  /** Place a user order. price in rupees (must be on the tick grid). */
  placeUserOrder(symbol, userId, { side, price, qty, tif }) {
    const m = this.get(symbol);
    if (!m) return { ok: false, status: 404, message: "Unknown symbol" };
    const p = Number(price);
    const q = Number(qty);
    const ticks = Math.round(p / m.tickValue);
    if (!Number.isFinite(p) || p <= 0 || Math.abs(ticks * m.tickValue - p) > 1e-9) {
      return { ok: false, status: 400, message: `Price must be a positive multiple of ₹${m.tickValue}` };
    }
    if (!Number.isInteger(q) || q <= 0) return { ok: false, status: 400, message: "Quantity must be a positive whole number of lots" };
    if (!["buy", "sell"].includes(side)) return { ok: false, status: 400, message: "side must be buy or sell" };
    const t = ["GTC", "IOC"].includes(tif) ? tif : "GTC";
    const gw = m.userGateway(userId);
    const { results, rejected } = gw.execute([{ type: "place", side, price: ticks, qty: q, tif: t }]);
    if (rejected.length) return { ok: false, status: 409, message: `Rejected by risk checks: ${rejected[0].reason}` };
    const r = results[0];
    return {
      ok: true,
      order: { id: r.order.id, side, price: p, qty: q, remaining: r.rested ? r.order.qty : 0 },
      fills: r.fills.map((f) => ({ price: f.price * m.tickValue, qty: f.qty, againstMarketMaker: f.makerOwner === AGENT })),
    };
  }

  cancelUserOrder(symbol, userId, id) {
    const m = this.get(symbol);
    if (!m) return false;
    return m.ex.cancel(`user:${userId}`, Number(id));
  }
}

module.exports = { LiveMarket, SYMBOLS };
