"use strict";
/**
 * Tournament adapter: newline-delimited JSON over stdin/stdout.
 *
 * The live tournament's wire protocol is not published yet, so the agent is
 * decoupled from transport. Each input line is one observation:
 *
 *   {"step":12,"bids":[[4995,10]],"asks":[[5005,8]],"trades":[{"price":5005,"qty":3,"aggressor":"buy"}],
 *    "fills":[{"side":"sell","price":5005,"qty":3,"step":12}],
 *    "position":{"inventory":-3,"cashTicks":15015},"openOrders":[{"id":7,"side":"buy","price":4995,"qty":10}],
 *    "killed":false}
 *
 * and each output line is the action list:
 *
 *   [{"type":"cancel","id":7},{"type":"place","side":"buy","price":4994,"qty":10,"tif":"POST_ONLY"}]
 *
 * Mapping to the organisers' protocol = rewriting this file only.
 * A local RiskGateway is not available here (we don't own the venue), so the
 * adapter re-applies the inventory/size checks client-side before emitting.
 *
 *   node src/mm/adapters/stdio.js [--max-inventory 100] [--max-order 25]
 */
const readline = require("readline");
const { BlitzMaker } = require("../agent/blitzMaker");

function clientSideGuard(actions, obs, { maxInventory, maxOrder }) {
  let restingBuy = 0;
  let restingSell = 0;
  const cancelled = new Set(actions.filter((a) => a.type === "cancel").map((a) => a.id));
  const cancelAll = actions.some((a) => a.type === "cancelAll");
  for (const o of obs.openOrders || []) {
    if (cancelAll || cancelled.has(o.id)) continue;
    if (o.side === "buy") restingBuy += o.qty;
    else restingSell += o.qty;
  }
  const inv = obs.position?.inventory ?? 0;
  const out = [];
  for (const a of actions) {
    if (a.type !== "place") {
      out.push(a);
      continue;
    }
    if (a.qty > maxOrder) continue;
    if (a.side === "buy" && inv + restingBuy + a.qty > maxInventory) continue;
    if (a.side === "sell" && inv - restingSell - a.qty < -maxInventory) continue;
    if (a.side === "buy") restingBuy += a.qty;
    else restingSell += a.qty;
    out.push(a);
  }
  return out;
}

function createHandler(opts = {}) {
  const cfg = { maxInventory: opts.maxInventory ?? 100, maxOrder: opts.maxOrder ?? 25 };
  const agent = new BlitzMaker({ maxInventory: cfg.maxInventory });
  return (line) => {
    let obs;
    try {
      obs = JSON.parse(line);
    } catch {
      return JSON.stringify([{ type: "cancelAll" }]); // fail safe on garbage input
    }
    let actions;
    try {
      actions = agent.onTick(obs);
    } catch {
      actions = [{ type: "cancelAll" }];
    }
    return JSON.stringify(clientSideGuard(actions, obs, cfg));
  };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const get = (k, d) => (argv.includes(k) ? Number(argv[argv.indexOf(k) + 1]) : d);
  const handle = createHandler({ maxInventory: get("--max-inventory", 100), maxOrder: get("--max-order", 25) });
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (line.trim()) process.stdout.write(handle(line) + "\n");
  });
}

module.exports = { createHandler, clientSideGuard };
