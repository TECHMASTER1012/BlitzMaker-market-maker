"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Exchange, MILLI } = require("../src/mm/core/exchange");
const { RiskGateway } = require("../src/mm/core/riskGateway");
const { Rng } = require("../src/mm/core/rng");

test("settlement is exact: cash and inventory are conserved (zero-sum incl. venue fees)", () => {
  const ex = new Exchange();
  const rng = new Rng(7);
  for (let i = 0; i < 20000; i++) {
    ex.beginStep(i);
    const owner = `P${rng.int(0, 5)}`;
    ex.submit(owner, { side: rng.bernoulli(0.5) ? "buy" : "sell", price: rng.int(4990, 5010), qty: rng.int(1, 15), tif: rng.bernoulli(0.3) ? "IOC" : "GTC" });
    if (rng.bernoulli(0.1)) ex.cancelAll(`P${rng.int(0, 5)}`);
    const t = ex.totals();
    assert.equal(t.cash, 0);
    assert.equal(t.inventory, 0);
  }
});

test("fees: taker pays 0.2 tick/lot, maker earns 0.1 tick/lot, venue keeps the difference", () => {
  const ex = new Exchange({ takerFeeMilli: 200, makerRebateMilli: 100 });
  ex.submit("M", { side: "sell", price: 5000, qty: 10 });
  ex.submit("T", { side: "buy", price: 5000, qty: 10, tif: "IOC" });
  assert.equal(ex.position("T").cash, -5000 * 10 * MILLI - 2000);
  assert.equal(ex.position("M").cash, 5000 * 10 * MILLI + 1000);
  assert.equal(ex.position("__exchange__").cash, 1000);
});

test("exchange refuses a fee schedule that would leak money", () => {
  assert.throws(() => new Exchange({ takerFeeMilli: 100, makerRebateMilli: 200 }), RangeError);
});

/**
 * Core risk invariant under attack: a deliberately malicious agent spams
 * oversized / crossing / limit-breaching orders while counterparties sweep
 * the book in both directions. |inventory| must never exceed the limit.
 */
test("ADVERSARIAL FUZZ: |inventory| <= maxInventory no matter what the agent or market does", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const rng = new Rng(seed);
    const ex = new Exchange();
    const gw = new RiskGateway(ex, "MM", { maxInventory: 50, maxOrderQty: 25, maxMsgsPerStep: 1000, priceBandTicks: 1e9 });
    for (let t = 1; t <= 3000; t++) {
      ex.beginStep(t);
      const actions = [];
      for (let k = 0; k < rng.int(1, 8); k++) {
        actions.push({ type: "place", side: rng.bernoulli(0.5) ? "buy" : "sell", price: rng.int(4980, 5020), qty: rng.int(1, 40), tif: ["GTC", "IOC", "POST_ONLY"][rng.int(0, 2)] });
      }
      if (rng.bernoulli(0.2)) actions.unshift({ type: "cancelAll" });
      gw.execute(actions);
      // hostile flow: big sweeps both ways
      ex.submit("SWEEPER", { side: rng.bernoulli(0.5) ? "buy" : "sell", price: rng.bernoulli(0.5) ? 6000 : 4000, qty: rng.int(1, 120), tif: "IOC" });
      ex.submit("LP", { side: rng.bernoulli(0.5) ? "buy" : "sell", price: rng.int(4980, 5020), qty: rng.int(1, 30) });
      const inv = ex.position("MM").inventory;
      assert.ok(Math.abs(inv) <= 50, `seed ${seed} step ${t}: inventory ${inv}`);
    }
    assert.ok(gw.rejects.inventory > 0, "the attack should actually have hit the limit check");
  }
});

test("size, band, throttle, self-cross and malformed checks reject (and never reach the book)", () => {
  const ex = new Exchange();
  ex.submit("LP", { side: "buy", price: 4999, qty: 5 });
  ex.submit("LP", { side: "sell", price: 5001, qty: 5 });
  const gw = new RiskGateway(ex, "MM", { maxOrderQty: 10, priceBandTicks: 50, maxMsgsPerStep: 3 });
  ex.beginStep(1);
  const r = gw.execute([
    { type: "place", side: "buy", price: 4990, qty: 11 }, // size
    { type: "place", side: "buy", price: 4000, qty: 1 }, // band
    { type: "place", side: "buy", price: 4990.5, qty: 1 }, // malformed
    { type: "teleport" }, // malformed
    null,
    { type: "place", side: "sell", price: 5010, qty: 1 },
    { type: "place", side: "buy", price: 5010, qty: 1, tif: "POST_ONLY" }, // self-cross vs own ask
    { type: "place", side: "buy", price: 4990, qty: 1 },
    { type: "place", side: "buy", price: 4989, qty: 1 },
    { type: "place", side: "buy", price: 4988, qty: 1 }, // throttle (4th accepted msg)
  ]);
  const reasons = r.rejected.map((x) => x.reason);
  assert.deepEqual(reasons, ["size", "band", "malformed", "malformed", "malformed", "selfCross", "throttle"]);
  assert.equal(ex.book.ordersOf("MM").length, 3);
});

test("kill switch: pulls all quotes, then only inventory-reducing orders pass", () => {
  const ex = new Exchange();
  const gw = new RiskGateway(ex, "MM", { maxDrawdownTicks: 100 });
  ex.submit("LP", { side: "sell", price: 5000, qty: 10 });
  ex.beginStep(1);
  gw.execute([{ type: "place", side: "buy", price: 5000, qty: 10, tif: "IOC" }]); // long 10
  gw.monitor(); // records peak equity at the last trade price
  assert.equal(gw.killed, false);
  gw.execute([{ type: "place", side: "sell", price: 5100, qty: 5 }]);
  ex.submit("LP", { side: "buy", price: 4900, qty: 1 });
  ex.submit("LP", { side: "sell", price: 4950, qty: 1 }); // mid falls ~ -75 ticks * 10 lots
  gw.monitor();
  assert.equal(gw.killed, true);
  assert.equal(ex.book.ordersOf("MM").length, 0, "all quotes pulled");
  ex.beginStep(2);
  const r = gw.execute([
    { type: "place", side: "buy", price: 4900, qty: 1 }, // increases long -> rejected
    { type: "place", side: "sell", price: 4960, qty: 11 }, // would flip short -> rejected
    { type: "place", side: "sell", price: 4960, qty: 10 }, // reduce-only -> ok
  ]);
  assert.deepEqual(r.rejected.map((x) => x.reason), ["killed", "killed"]);
  assert.equal(ex.book.ordersOf("MM").length, 1);
});
