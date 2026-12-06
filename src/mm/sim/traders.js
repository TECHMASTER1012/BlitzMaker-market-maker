"use strict";
/**
 * Simulated market participants. Each has an `owner` id and an
 * `act(ctx)` method; ctx = { ex, step, V, publicV, lastJump }.
 * They read the book directly (they are part of the simulated world) and
 * trade through the same Exchange API as the market maker.
 */

const clampInt = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(x)));

/** Passive background liquidity anchored to a lagged public view of value. */
class BackgroundLP {
  constructor(owner, rng, { refreshProb = 0.35, minHalf = 3, maxHalf = 9, minSize = 3, maxSize = 12 } = {}) {
    Object.assign(this, { owner, rng, refreshProb, minHalf, maxHalf, minSize, maxSize });
  }
  act({ ex, publicV }) {
    if (!this.rng.bernoulli(this.refreshProb)) return;
    ex.cancelAll(this.owner);
    const levels = this.rng.int(1, 3);
    for (let i = 0; i < levels; i++) {
      const h = this.rng.uniform(this.minHalf, this.maxHalf) + i * 2;
      const bid = Math.floor(publicV - h);
      const ask = Math.ceil(publicV + h);
      ex.submit(this.owner, { side: "buy", price: bid, qty: this.rng.int(this.minSize, this.maxSize), tif: "POST_ONLY" });
      ex.submit(this.owner, { side: "sell", price: ask, qty: this.rng.int(this.minSize, this.maxSize), tif: "POST_ONLY" });
    }
  }
}

/** Uninformed liquidity takers: Poisson arrivals, random side, marketable-limit IOC. */
class NoiseTaker {
  constructor(owner, rng, { rate = 0.6, meanSize = 4, slippage = 3 } = {}) {
    Object.assign(this, { owner, rng, rate, meanSize, slippage });
  }
  act({ ex }) {
    const n = this.rng.poisson(this.rate);
    for (let i = 0; i < n; i++) {
      const buy = this.rng.bernoulli(0.5);
      const qty = clampInt(1 + this.rng.exponential(1 / this.meanSize), 1, 15);
      if (buy) {
        const a = ex.book.bestAsk();
        if (a !== null) ex.submit(this.owner, { side: "buy", price: a + this.slippage, qty, tif: "IOC" });
      } else {
        const b = ex.book.bestBid();
        if (b !== null) ex.submit(this.owner, { side: "sell", price: Math.max(1, b - this.slippage), qty, tif: "IOC" });
      }
    }
  }
}

/** Knows true value V; takes any liquidity mispriced by more than `edge`. */
class InformedTrader {
  constructor(owner, rng, { prob = 0.1, edge = 3, minSize = 5, maxSize = 20 } = {}) {
    Object.assign(this, { owner, rng, prob, edge, minSize, maxSize });
  }
  act({ ex, V }) {
    if (!this.rng.bernoulli(this.prob)) return;
    const a = ex.book.bestAsk();
    const b = ex.book.bestBid();
    const qty = this.rng.int(this.minSize, this.maxSize);
    if (a !== null && a < V - this.edge) ex.submit(this.owner, { side: "buy", price: Math.floor(V - this.edge), qty, tif: "IOC" });
    else if (b !== null && b > V + this.edge) ex.submit(this.owner, { side: "sell", price: Math.ceil(V + this.edge), qty, tif: "IOC" });
  }
}

/** Informed trader that splits orders into 1–3 lot clips to evade size-based detection. */
class StealthInformed extends InformedTrader {
  constructor(owner, rng, opts = {}) {
    super(owner, rng, { prob: 0.6, edge: 2, minSize: 1, maxSize: 3, ...opts });
  }
}

/**
 * Latency arbitrageur. When V jumps it races the market maker: with
 * probability fastProb it acts BEFORE the maker can re-quote (simulator calls
 * actFast), sweeping every stale level.
 */
class Sniper {
  constructor(owner, rng, { fastProb = 0.6, edge = 2, maxQty = 60 } = {}) {
    Object.assign(this, { owner, rng, fastProb, edge, maxQty });
    this.wonRace = false;
  }
  actFast(ctx) {
    this.wonRace = ctx.lastJump !== 0 && this.rng.bernoulli(this.fastProb);
    if (this.wonRace) this._sweep(ctx);
  }
  act(ctx) {
    if (ctx.lastJump !== 0 && !this.wonRace) this._sweep(ctx);
  }
  _sweep({ ex, V }) {
    const a = ex.book.bestAsk();
    const b = ex.book.bestBid();
    if (a !== null && a < V - this.edge) ex.submit(this.owner, { side: "buy", price: Math.floor(V - this.edge), qty: this.maxQty, tif: "IOC" });
    if (b !== null && b > V + this.edge) ex.submit(this.owner, { side: "sell", price: Math.ceil(V + this.edge), qty: this.maxQty, tif: "IOC" });
  }
}

/**
 * Layering / spoofing. Builds a wall of non-bona-fide orders on one side to
 * fake pressure (pulling naive microprice estimators), then hits the
 * opposite side into whoever chased it, then cancels the wall.
 */
class Spoofer {
  constructor(owner, rng, { cycle = 25, wallSize = 80, hitSize = 15 } = {}) {
    Object.assign(this, { owner, rng, cycle, wallSize, hitSize });
    this.phase = 0;
    this.dir = 1;
  }
  act({ ex }) {
    this.phase = (this.phase + 1) % this.cycle;
    const b = ex.book.bestBid();
    const a = ex.book.bestAsk();
    if (b === null || a === null) return;
    if (this.phase === 1) {
      this.dir = this.rng.bernoulli(0.5) ? 1 : -1;
      ex.cancelAll(this.owner);
      for (let i = 0; i < 3; i++) {
        if (this.dir > 0) ex.submit(this.owner, { side: "buy", price: b - i, qty: this.wallSize, tif: "POST_ONLY" });
        else ex.submit(this.owner, { side: "sell", price: a + i, qty: this.wallSize, tif: "POST_ONLY" });
      }
    } else if (this.phase >= 3 && this.phase <= 5) {
      // trade against whoever leaned into the fake pressure
      if (this.dir > 0) ex.submit(this.owner, { side: "sell", price: b, qty: this.hitSize, tif: "IOC" });
      else ex.submit(this.owner, { side: "buy", price: a, qty: this.hitSize, tif: "IOC" });
    } else if (this.phase === 6) {
      ex.cancelAll(this.owner);
    }
  }
}

/** Momentum ignition: aggressive one-way buying/selling campaign, then a dump. */
class MomentumIgnition {
  constructor(owner, rng, { every = 400, pushSteps = 30, dumpSteps = 15, pushQty = 8 } = {}) {
    Object.assign(this, { owner, rng, every, pushSteps, dumpSteps, pushQty });
    this.dir = 1;
  }
  act({ ex, step }) {
    const k = step % this.every;
    if (k === 0) this.dir = this.rng.bernoulli(0.5) ? 1 : -1;
    const pos = ex.position(this.owner).inventory;
    const b = ex.book.bestBid();
    const a = ex.book.bestAsk();
    if (k < this.pushSteps) {
      if (this.dir > 0 && a !== null) ex.submit(this.owner, { side: "buy", price: a + 2, qty: this.pushQty, tif: "IOC" });
      if (this.dir < 0 && b !== null) ex.submit(this.owner, { side: "sell", price: Math.max(1, b - 2), qty: this.pushQty, tif: "IOC" });
    } else if (k < this.pushSteps + this.dumpSteps && pos !== 0) {
      const q = Math.min(Math.abs(pos), this.pushQty * 3);
      if (pos > 0 && b !== null) ex.submit(this.owner, { side: "sell", price: Math.max(1, b - 4), qty: q, tif: "IOC" });
      if (pos < 0 && a !== null) ex.submit(this.owner, { side: "buy", price: a + 4, qty: q, tif: "IOC" });
    }
  }
}

/** A simple competing market maker (stand-in for tournament opponents). */
class CompetitorMM {
  constructor(owner, rng, { half = 2, size = 5, maxInv = 60 } = {}) {
    Object.assign(this, { owner, rng, half, size, maxInv });
  }
  act({ ex }) {
    ex.cancelAll(this.owner);
    const b = ex.book.bestBid();
    const a = ex.book.bestAsk();
    if (b === null || a === null) return;
    const mid = (a + b) / 2;
    const inv = ex.position(this.owner).inventory;
    if (inv < this.maxInv) ex.submit(this.owner, { side: "buy", price: Math.floor(mid - this.half), qty: this.size, tif: "POST_ONLY" });
    if (inv > -this.maxInv) ex.submit(this.owner, { side: "sell", price: Math.ceil(mid + this.half), qty: this.size, tif: "POST_ONLY" });
  }
}

module.exports = {
  BackgroundLP,
  NoiseTaker,
  InformedTrader,
  StealthInformed,
  Sniper,
  Spoofer,
  MomentumIgnition,
  CompetitorMM,
};
