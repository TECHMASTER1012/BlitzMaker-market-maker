const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { SYMBOLS } = require("../market/liveMarket");

/**
 * /api/market — Live Exchange (continuous trading vs the BlitzMaker agent).
 *   GET    /                    symbols + headline stats
 *   GET    /:symbol             full snapshot (book, tape, agent telemetry)
 *   GET    /:symbol/me          your position and open orders     (auth)
 *   POST   /:symbol/orders      { side, price (₹), qty, tif }    (auth)
 *   DELETE /:symbol/orders/:id  cancel your order                 (auth)
 */
module.exports = function marketRoutes(market) {
  const router = express.Router();

  router.get("/", (req, res) => {
    const symbols = Object.keys(SYMBOLS).map((s) => {
      const snap = market.get(s).snapshot({ revealTruth: false });
      return { symbol: s, label: snap.label, lastPrice: snap.lastPrice, agentMode: snap.agent.mode, agentPnl: snap.agent.pnl };
    });
    res.json({ success: true, symbols });
  });

  router.get("/:symbol", (req, res) => {
    const m = market.get(req.params.symbol);
    if (!m) return res.status(404).json({ success: false, message: "Unknown symbol" });
    res.json({ success: true, snapshot: m.snapshot() });
  });

  router.get("/:symbol/me", requireAuth, (req, res) => {
    const m = market.get(req.params.symbol);
    if (!m) return res.status(404).json({ success: false, message: "Unknown symbol" });
    res.json({ success: true, me: m.userView(req.user.id) });
  });

  router.post("/:symbol/orders", requireAuth, (req, res) => {
    const r = market.placeUserOrder(req.params.symbol, req.user.id, req.body || {});
    if (!r.ok) return res.status(r.status).json({ success: false, message: r.message });
    res.status(201).json({ success: true, order: r.order, fills: r.fills });
  });

  router.delete("/:symbol/orders/:id", requireAuth, (req, res) => {
    const ok = market.cancelUserOrder(req.params.symbol, req.user.id, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: "Order not found" });
    res.json({ success: true });
  });

  return router;
};
