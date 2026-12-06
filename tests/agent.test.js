"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { glft, snapQuotes, reconcile } = require("../src/mm/agent/quoting");
const { BlitzMaker } = require("../src/mm/agent/blitzMaker");
const { FairValueFilter } = require("../src/mm/agent/fairValue");
const { ToxicityModel } = require("../src/mm/agent/toxicity");
const { VolatilityEstimator } = require("../src/mm/agent/volatility");
const { IntensityEstimator } = require("../src/mm/agent/intensity");
const { Rng } = require("../src/mm/core/rng");

const obs = (over = {}) => ({
  step: 1,
  bids: [[4995, 10]],
  asks: [[5005, 10]],
  trades: [],
  fills: [],
  position: { inventory: 0, cashTicks: 0 },
  openOrders: [],
  ...over,
});

test("GLFT: skew is monotone in inventory and symmetric at q = 0", () => {
  const p = { sigma: 1.5, gamma: 0.05, k: 0.3, A: 0.5 };
  const z = glft({ ...p, q: 0 });
  assert.ok(Math.abs(z.deltaBid - z.deltaAsk) < 1e-12);
  let prev = glft({ ...p, q: -10 });
  for (let q = -9; q <= 10; q++) {
    const g = glft({ ...p, q });
    assert.ok(g.deltaBid > prev.deltaBid, "longer => bid further away");
    assert.ok(g.deltaAsk < prev.deltaAsk, "longer => ask closer");
    prev = g;
  }
});

test("GLFT stays finite on degenerate calibrations", () => {
  for (const k of [1e-9, 1e-3, 0.05, 3, 1e6])
    for (const gamma of [1e-9, 0.05, 10, 1e6])
      for (const A of [0, 1e-9, 5]) {
        const g = glft({ q: 3, sigma: 2, gamma, k, A });
        assert.ok(Number.isFinite(g.deltaBid) && Number.isFinite(g.deltaAsk), JSON.stringify({ k, gamma, A }));
      }
});

test("snapQuotes FUZZ: integer, bid < ask, never crosses the opposite touch, within band", () => {
  const rng = new Rng(3);
  for (let i = 0; i < 20000; i++) {
    const fair = rng.uniform(1000, 9000);
    const bestBid = rng.bernoulli(0.1) ? null : Math.floor(fair + rng.uniform(-20, 5));
    const bestAsk = rng.bernoulli(0.1) ? null : Math.ceil((bestBid ?? fair) + rng.uniform(1, 25));
    const s = snapQuotes({ bid: fair + rng.uniform(-30, 30), ask: fair + rng.uniform(-30, 30), fair, bestBid, bestAsk, minSpread: 2, maxDev: 150 });
    if (s.bid !== null) {
      assert.ok(Number.isInteger(s.bid));
      if (bestAsk !== null) assert.ok(s.bid < bestAsk);
      assert.ok(Math.abs(s.bid - fair) <= 150);
    }
    if (s.ask !== null) {
      assert.ok(Number.isInteger(s.ask));
      if (bestBid !== null) assert.ok(s.ask > bestBid);
    }
    if (s.bid !== null && s.ask !== null) assert.ok(s.ask > s.bid);
  }
  assert.deepEqual(snapQuotes({ bid: NaN, ask: 1, fair: 1, bestBid: null, bestAsk: null }), { bid: null, ask: null });
});

test("reconcile keeps identical resting orders (queue priority) and cancels before placing", () => {
  const open = [
    { id: 1, side: "buy", price: 99, qty: 10 },
    { id: 2, side: "sell", price: 105, qty: 10 },
    { id: 3, side: "sell", price: 106, qty: 3 },
  ];
  const acts = reconcile(open, { buy: { price: 99, qty: 10 }, sell: { price: 104, qty: 10 } });
  assert.deepEqual(acts.map((a) => a.type), ["cancel", "cancel", "place"]);
  assert.ok(!acts.some((a) => a.id === 1));
});

test("agent never throws on hostile / degenerate observations", () => {
  const a = new BlitzMaker({ maxInventory: 100 });
  const cases = [
    null,
    {},
    obs({ bids: [], asks: [] }),
    obs({ asks: [] }),
    obs({ bids: [] }),
    obs({ bids: [[NaN, 5]] }),
    obs({ bids: "garbage" }),
    obs({ position: { inventory: Infinity } }),
    obs({ trades: [{ price: NaN, qty: 5, aggressor: "buy" }, { price: 5000, qty: -1, aggressor: "sell" }] }),
    obs({ bids: [[5010, 10]], asks: [[5000, 10]] }), // crossed input book
    obs({ bids: [[4999, 1e9]], asks: [[5001, 1]] }), // absurd size
  ];
  for (const c of cases) {
    const acts = a.onTick(c);
    assert.ok(Array.isArray(acts));
    for (const x of acts) if (x.type === "place") assert.ok(Number.isInteger(x.price) && Number.isInteger(x.qty) && x.qty > 0);
  }
  assert.ok(a.stats().badInput >= 4);
});

test("agent pulls quotes when there is no two-sided reference price", () => {
  const a = new BlitzMaker();
  const acts = a.onTick(obs({ bids: [], asks: [], openOrders: [{ id: 9, side: "buy", price: 1, qty: 1 }] }));
  assert.deepEqual(acts, [{ type: "cancelAll" }]);
});

test("inventory skew: a long book quotes lower (and smaller bid) than a flat book", () => {
  const flat = new BlitzMaker({ maxInventory: 100 });
  const long = new BlitzMaker({ maxInventory: 100 });
  let f;
  let l;
  for (let t = 1; t <= 50; t++) {
    f = flat.onTick(obs({ step: t }));
    l = long.onTick(obs({ step: t, position: { inventory: 60, cashTicks: 0 } }));
  }
  const px = (acts, side) => acts.find((x) => x.type === "place" && x.side === side);
  assert.ok(flat.state().bid.price > long.state().bid.price);
  assert.ok(flat.state().ask.price > long.state().ask.price);
  assert.ok(flat.state().bid.qty > long.state().bid.qty);
  assert.ok(px(f, "buy") && px(l, "sell"));
});

test("unwind mode: near the limit the agent only quotes the reducing side", () => {
  const a = new BlitzMaker({ maxInventory: 100 });
  for (let t = 1; t <= 5; t++) a.onTick(obs({ step: t, position: { inventory: 85, cashTicks: 0 } }));
  assert.equal(a.state().mode, "unwind");
  assert.equal(a.state().bid, null);
  assert.ok(a.state().ask !== null);
});

test("spoofing resilience: a 100x wall on the bid barely moves fair value", () => {
  const f1 = new FairValueFilter();
  const f2 = new FairValueFilter();
  for (let i = 0; i < 100; i++) {
    f1.update({ bids: [[4995, 10]], asks: [[5005, 10]], trades: [], sigma2: 1 });
    f2.update({ bids: [[4995, 10]], asks: [[5005, 10]], trades: [], sigma2: 1 });
  }
  const naiveMicro = 4995 + 10 * (1000 / 1010); // ~5004.9
  for (let i = 0; i < 5; i++) f2.update({ bids: [[4995, 1000]], asks: [[5005, 10]], trades: [], sigma2: 1 });
  assert.ok(f2.x - f1.x < 3.5, `fair moved ${f2.x - f1.x}`);
  assert.ok(naiveMicro - f1.x > 4.5, "an unclipped microprice would have moved ~5 ticks");
});

test("fair value catches a genuine jump within a few steps (persistence re-open)", () => {
  const f = new FairValueFilter();
  for (let i = 0; i < 200; i++) f.update({ bids: [[4999, 10]], asks: [[5001, 10]], trades: [], sigma2: 0.5 });
  let steps = 0;
  while (Math.abs(f.x - 5060) > 5 && steps < 50) {
    f.update({ bids: [[5059, 10]], asks: [[5061, 10]], trades: [{ price: 5060, qty: 5, aggressor: "buy" }], sigma2: 0.5 });
    steps++;
  }
  assert.ok(steps <= 8, `took ${steps} steps`);
});

test("VPIN rises under one-sided (informed) flow and stays low under balanced flow", () => {
  const bal = new ToxicityModel();
  const tox = new ToxicityModel();
  const rng = new Rng(5);
  for (let i = 0; i < 400; i++) {
    bal.onTrades([{ price: 1, qty: rng.int(1, 6), aggressor: rng.bernoulli(0.5) ? "buy" : "sell" }]);
    tox.onTrades([{ price: 1, qty: rng.int(1, 6), aggressor: rng.bernoulli(0.9) ? "buy" : "sell" }]);
  }
  assert.ok(bal.vpin < 0.4, `balanced vpin ${bal.vpin}`);
  assert.ok(tox.vpin > 0.7, `toxic vpin ${tox.vpin}`);
  assert.ok(tox.score(1) > bal.score(1));
});

test("markouts: being repeatedly picked off on the bid makes the buy-side markout negative", () => {
  const m = new ToxicityModel({ horizon: 5 });
  for (let t = 0; t < 200; t++) {
    m.onOwnFills([{ side: "buy", price: 5000, qty: 5, step: t }], t);
    m.resolveMarkouts(t, 4990); // value sits 10 ticks below where we keep buying
  }
  assert.ok(m.markout.buy < -8);
  assert.equal(m.markout.sell, 0);
});

test("volatility: a jump is flagged but does not blow up diffusive sigma", () => {
  const v = new VolatilityEstimator({ init: 1 });
  const rng = new Rng(1);
  for (let i = 0; i < 500; i++) v.update(rng.normal());
  const before = v.sigma();
  assert.equal(v.update(60), true);
  assert.ok(v.sigma() < before * 1.1);
});

test("intensity calibration recovers k from synthetic exponential fills", () => {
  const est = new IntensityEstimator({ halfLife: 1e9 });
  const rng = new Rng(11);
  const kTrue = 0.4;
  for (let i = 0; i < 20000; i++) {
    const trades = [];
    if (rng.bernoulli(0.5)) trades.push({ aggressor: "buy", price: 1000 + rng.exponential(kTrue), qty: 1 });
    if (rng.bernoulli(0.5)) trades.push({ aggressor: "sell", price: 1000 - rng.exponential(kTrue), qty: 1 });
    est.update(trades, 1000);
  }
  assert.ok(Math.abs(est.k - kTrue) < 0.08, `k=${est.k}`);
});
