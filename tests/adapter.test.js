"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHandler, clientSideGuard } = require("../src/mm/adapters/stdio");

test("stdio adapter: garbage line => cancelAll, valid line => JSON action list", () => {
  const h = createHandler();
  assert.deepEqual(JSON.parse(h("{not json")), [{ type: "cancelAll" }]);
  const out = JSON.parse(
    h(JSON.stringify({ step: 1, bids: [[4995, 10]], asks: [[5005, 10]], trades: [], fills: [], position: { inventory: 0, cashTicks: 0 }, openOrders: [] }))
  );
  assert.ok(Array.isArray(out));
  assert.ok(out.some((a) => a.type === "place" && a.side === "buy"));
});

test("client-side guard drops orders that could breach the inventory limit", () => {
  const obs = { position: { inventory: 95 }, openOrders: [{ id: 1, side: "buy", price: 1, qty: 3 }] };
  const out = clientSideGuard(
    [
      { type: "place", side: "buy", price: 1, qty: 5 }, // 95 + 3 + 5 > 100
      { type: "place", side: "sell", price: 2, qty: 30 }, // > maxOrder
      { type: "place", side: "sell", price: 2, qty: 10 },
    ],
    obs,
    { maxInventory: 100, maxOrder: 25 }
  );
  assert.deepEqual(out, [{ type: "place", side: "sell", price: 2, qty: 10 }]);
});
