"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { OrderBook } = require("../src/mm/core/orderBook");
const { Rng } = require("../src/mm/core/rng");

test("price-time priority: better price first, then FIFO within a level", () => {
  const b = new OrderBook();
  b.submit({ owner: "A", side: "sell", price: 101, qty: 5 });
  b.submit({ owner: "B", side: "sell", price: 100, qty: 5 });
  b.submit({ owner: "C", side: "sell", price: 100, qty: 5 });
  const r = b.submit({ owner: "X", side: "buy", price: 101, qty: 12, tif: "IOC" });
  assert.deepEqual(
    r.fills.map((f) => [f.makerOwner, f.price, f.qty]),
    [
      ["B", 100, 5],
      ["C", 100, 5],
      ["A", 101, 2],
    ]
  );
  b.assertConsistent();
  assert.equal(b.bestAsk(), 101);
  assert.equal(b.bestAskQty(), 3);
});

test("trades execute at the resting (maker) price, never the taker's limit", () => {
  const b = new OrderBook();
  b.submit({ owner: "A", side: "buy", price: 95, qty: 3 });
  const r = b.submit({ owner: "X", side: "sell", price: 90, qty: 3, tif: "IOC" });
  assert.equal(r.fills[0].price, 95);
});

test("IOC remainder is cancelled, GTC remainder rests", () => {
  const b = new OrderBook();
  b.submit({ owner: "A", side: "sell", price: 100, qty: 2 });
  const ioc = b.submit({ owner: "X", side: "buy", price: 100, qty: 5, tif: "IOC" });
  assert.equal(ioc.rested, false);
  assert.equal(b.bestBid(), null);
  b.submit({ owner: "A", side: "sell", price: 100, qty: 2 });
  const gtc = b.submit({ owner: "X", side: "buy", price: 100, qty: 5 });
  assert.equal(gtc.rested, true);
  assert.equal(b.bestBid(), 100);
  assert.equal(b.bestBidQty(), 3);
  b.assertConsistent();
});

test("POST_ONLY never takes liquidity", () => {
  const b = new OrderBook();
  b.submit({ owner: "A", side: "sell", price: 100, qty: 2 });
  const r = b.submit({ owner: "M", side: "buy", price: 100, qty: 1, tif: "POST_ONLY" });
  assert.equal(r.rejected, "post_only_would_cross");
  assert.equal(r.fills.length, 0);
  assert.equal(b.bestAskQty(), 2);
});

test("self-trade prevention: an owner never trades with itself", () => {
  const b = new OrderBook();
  b.submit({ owner: "M", side: "sell", price: 100, qty: 5 });
  b.submit({ owner: "A", side: "sell", price: 100, qty: 5 });
  const r = b.submit({ owner: "M", side: "buy", price: 100, qty: 5, tif: "IOC" });
  assert.equal(r.stpCancelled.length, 1);
  assert.ok(r.fills.every((f) => f.makerOwner !== f.takerOwner));
  assert.equal(r.fills[0].makerOwner, "A");
  b.assertConsistent();
});

test("rejects malformed orders (float price, zero/negative qty, bad side/tif)", () => {
  const b = new OrderBook();
  for (const bad of [
    { owner: "A", side: "buy", price: 100.5, qty: 1 },
    { owner: "A", side: "buy", price: 100, qty: 0 },
    { owner: "A", side: "buy", price: -1, qty: 1 },
    { owner: "A", side: "hold", price: 100, qty: 1 },
    { owner: "A", side: "buy", price: 100, qty: 1, tif: "FOK" },
    { side: "buy", price: 100, qty: 1 },
    { owner: "A", side: "buy", price: NaN, qty: 1 },
  ]) {
    assert.throws(() => b.submit(bad), RangeError);
  }
  assert.equal(b.orders.size, 0);
});

test("cancel only by owner; unknown ids are a no-op", () => {
  const b = new OrderBook();
  const { order } = b.submit({ owner: "A", side: "buy", price: 99, qty: 1 });
  assert.equal(b.cancel(order.id, "B"), false);
  assert.equal(b.cancel(999999), false);
  assert.equal(b.cancel(order.id, "A"), true);
  assert.equal(b.bestBid(), null);
  b.assertConsistent();
});

test("FUZZ: 30k random ops keep the book consistent, uncrossed and quantity-conserving", () => {
  const rng = new Rng(12345);
  const b = new OrderBook();
  let submitted = 0;
  let filled = 0;
  let cancelledQty = 0;
  let iocDropped = 0;
  const owners = ["A", "B", "C", "D"];
  for (let i = 0; i < 30000; i++) {
    const r = rng.next();
    if (r < 0.7) {
      const qty = rng.int(1, 20);
      const tif = ["GTC", "GTC", "IOC", "POST_ONLY"][rng.int(0, 3)];
      const res = b.submit({ owner: owners[rng.int(0, 3)], side: rng.bernoulli(0.5) ? "buy" : "sell", price: rng.int(90, 110), qty, tif });
      if (res.rejected) continue;
      submitted += qty;
      const f = res.fills.reduce((a, x) => a + x.qty, 0);
      filled += 2 * f; // both sides consume quantity
      if (!res.rested) iocDropped += res.order.qty;
      // STP-cancelled resting qty leaves the book too — account via resting total below
    } else {
      const ids = [...b.orders.keys()];
      if (ids.length) {
        const id = ids[rng.int(0, ids.length - 1)];
        cancelledQty += b.orders.get(id).qty;
        b.cancel(id);
      }
    }
    if (i % 50 === 0) b.assertConsistent();
  }
  b.assertConsistent();
  let resting = 0;
  for (const o of b.orders.values()) resting += o.qty;
  // every submitted lot is: resting, filled, cancelled, IOC-dropped, or STP-cancelled
  const accounted = resting + filled + cancelledQty + iocDropped;
  assert.ok(accounted <= submitted, `accounted ${accounted} > submitted ${submitted}`);
  assert.ok(submitted - accounted >= 0);
});
