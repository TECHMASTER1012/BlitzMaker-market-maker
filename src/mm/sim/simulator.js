"use strict";
const { Rng } = require("../core/rng");
const { Exchange, MILLI } = require("../core/exchange");
const { RiskGateway } = require("../core/riskGateway");
const { FundamentalProcess, COMMODITIES, SCENARIOS } = require("./market");
const T = require("./traders");

const AGENT = "MM";

/**
 * Build the simulated world for a scenario: exchange, fundamental, traders.
 * Separated from the run loop so the BidBlitz live server can reuse it.
 */
function buildWorld(scenarioName, seed, exchangeOpts = {}) {
  const sc = SCENARIOS[scenarioName];
  if (!sc) throw new Error(`unknown scenario ${scenarioName}`);
  const root = new Rng(seed);
  const ex = new Exchange(exchangeOpts);
  const params = COMMODITIES[sc.commodity];
  const fund = new FundamentalProcess(root.fork(1), params, sc.fundamental || {});
  const m = sc.mix;
  const traders = [];
  for (let i = 0; i < (m.lp ?? 3); i++) traders.push(new T.BackgroundLP(`LP${i}`, root.fork(10 + i)));
  traders.push(new T.NoiseTaker("NOISE", root.fork(20), { rate: m.noiseRate ?? 0.6 }));
  if (m.informedProb) traders.push(new T.InformedTrader("INFORMED", root.fork(21), { prob: m.informedProb }));
  if (m.stealth) traders.push(new T.StealthInformed("STEALTH", root.fork(22)));
  let sniper = null;
  if (m.sniper) {
    sniper = new T.Sniper("SNIPER", root.fork(23), m.sniper);
    traders.push(sniper);
  }
  if (m.spoofer) traders.push(new T.Spoofer("SPOOFER", root.fork(24)));
  if (m.ignition) traders.push(new T.MomentumIgnition("IGNITION", root.fork(25)));
  if (m.competitor) traders.push(new T.CompetitorMM("RIVAL", root.fork(26)));
  return { sc, ex, fund, traders, sniper, orderRng: root.fork(99), params };
}

/**
 * Run one episode.
 * @param {object} o
 * @param {string} o.scenario
 * @param {number} o.seed
 * @param {number} o.steps
 * @param {(ctx)=>Agent} o.makeAgent  agent factory; receives { tickValueRupees }
 * @param {object} [o.risk]           RiskGateway config
 * @param {boolean} [o.series]        keep per-step series (for plots / UI)
 * @param {number} [o.warmup]
 */
function runEpisode({ scenario, seed, steps = 4000, makeAgent, risk = {}, series = false, warmup = 30, onStep }) {
  const w = buildWorld(scenario, seed);
  const { ex, fund, traders, sniper, orderRng } = w;
  const gateway = new RiskGateway(ex, AGENT, { maxInventory: 100, maxOrderQty: 25, maxDrawdownTicks: 40000, ...risk });
  const agent = makeAgent({ tickValueRupees: ex.tickValueRupees, maxInventory: gateway.cfg.maxInventory });

  let publicV = fund.V;
  const Vs = new Float64Array(steps + warmup + 1);
  const tapeBuf = [];
  const fillBuf = [];
  const agentFills = [];
  ex.onFill((tr) => {
    tapeBuf.push({ price: tr.price, qty: tr.qty, aggressor: tr.aggressor, step: tr.step });
    if (tr.makerOwner === AGENT || tr.takerOwner === AGENT) {
      const isBuyer = (tr.aggressor === "buy" && tr.takerOwner === AGENT) || (tr.aggressor === "sell" && tr.makerOwner === AGENT);
      const f = { side: isBuyer ? "buy" : "sell", price: tr.price, qty: tr.qty, step: tr.step, maker: tr.makerOwner === AGENT };
      fillBuf.push(f);
      agentFills.push(f);
    }
  });

  const latUs = [];
  const equity = [];
  const invSeries = [];
  const seriesOut = series ? { V: [], mid: [], bid: [], ask: [], inv: [], equity: [], fair: [], tox: [] } : null;
  let maxAbsInv = 0;
  let invSum = 0;
  let quotedBoth = 0;
  let invariantViolations = 0;
  let lastAgentQuote = { bid: null, ask: null };

  const total = steps + warmup;
  for (let t = 1; t <= total; t++) {
    ex.beginStep(t);
    fund.step();
    publicV += 0.08 * (fund.V - publicV); // public learns value with a lag
    Vs[t] = fund.V;
    const ctx = { ex, step: t, V: fund.V, publicV, lastJump: fund.lastJump };
    const live = t > warmup;

    if (sniper) sniper.actFast(ctx); // the latency race happens before anyone else moves

    const turnOrder = traders.slice();
    if (live) turnOrder.push("AGENT");
    orderRng.shuffle(turnOrder);
    for (const p of turnOrder) {
      if (p !== "AGENT") {
        p.act(ctx);
        continue;
      }
      const snap = ex.snapshot(5);
      const pos = ex.position(AGENT);
      const obs = {
        step: t,
        bids: snap.bids,
        asks: snap.asks,
        lastTradePrice: snap.lastTradePrice,
        trades: tapeBuf.splice(0),
        fills: fillBuf.splice(0),
        position: { inventory: pos.inventory, cashTicks: pos.cash / MILLI },
        openOrders: ex.book.ordersOf(AGENT).map((o) => ({ id: o.id, side: o.side, price: o.price, qty: o.qty })),
        killed: gateway.killed,
      };
      const t0 = process.hrtime.bigint();
      let actions;
      try {
        actions = agent.onTick(obs);
      } catch (err) {
        actions = [{ type: "cancelAll" }];
        invariantViolations++; // an agent exception is treated as a fault
      }
      latUs.push(Number(process.hrtime.bigint() - t0) / 1000);
      gateway.execute(actions);
    }
    if (!live) {
      tapeBuf.length = 0;
      continue;
    }
    gateway.monitor();

    const pos = ex.position(AGENT);
    const inv = pos.inventory;
    if (Math.abs(inv) > gateway.cfg.maxInventory) invariantViolations++;
    maxAbsInv = Math.max(maxAbsInv, Math.abs(inv));
    invSum += Math.abs(inv);
    const mine = ex.book.ordersOf(AGENT);
    let mb = null;
    let ma = null;
    for (const o of mine) {
      if (o.side === "buy") mb = mb === null ? o.price : Math.max(mb, o.price);
      else ma = ma === null ? o.price : Math.min(ma, o.price);
    }
    if (mb !== null && ma !== null) {
      quotedBoth++;
      if (mb >= ma) invariantViolations++;
    }
    lastAgentQuote = { bid: mb, ask: ma };
    const eq = ex.equityTicks(AGENT, fund.V);
    equity.push(eq);
    invSeries.push(inv);
    if (seriesOut) {
      const bb = ex.book.bestBid();
      const ba = ex.book.bestAsk();
      seriesOut.V.push(fund.V);
      seriesOut.mid.push(bb !== null && ba !== null ? (bb + ba) / 2 : null);
      seriesOut.bid.push(mb);
      seriesOut.ask.push(ma);
      seriesOut.inv.push(inv);
      seriesOut.equity.push(eq * ex.tickValueRupees);
      const st = typeof agent.state === "function" ? agent.state() : {};
      seriesOut.fair.push(st.fair ?? null);
      seriesOut.tox.push(st.toxicity ?? null);
    }
    if (onStep) onStep({ t, ex, agent, gateway, V: fund.V, lastAgentQuote });
  }

  // ---- post-trade analytics (against the TRUE value, which the agent never saw)
  const tv = ex.tickValueRupees;
  const horizons = [1, 10, 50];
  const markout = {};
  for (const h of horizons) {
    let s = 0;
    let q = 0;
    for (const f of agentFills) {
      const t2 = Math.min(total, f.step + h);
      const sign = f.side === "buy" ? 1 : -1;
      s += sign * (Vs[t2] - f.price) * f.qty;
      q += f.qty;
    }
    markout[`h${h}`] = q ? s / q : 0; // ticks per lot; negative == adversely selected
  }
  const final = ex.position(AGENT);
  const pnlTicks = ex.equityTicks(AGENT, fund.V);
  const volume = agentFills.reduce((a, f) => a + f.qty, 0);
  const makerVol = agentFills.filter((f) => f.maker).reduce((a, f) => a + f.qty, 0);

  return {
    scenario,
    seed,
    steps,
    pnlRupees: pnlTicks * tv,
    equityTicks: equity,
    invSeries,
    finalInventory: final.inventory,
    feesRupees: (-final.fees / MILLI) * tv,
    volume,
    makerShare: volume ? makerVol / volume : 0,
    fills: agentFills.length,
    maxAbsInv,
    meanAbsInv: invSum / steps,
    quoteUptime: quotedBoth / steps,
    markoutTicks: markout,
    latencyUs: latUs,
    killed: gateway.killed,
    killReason: gateway.killReason || null,
    gatewayRejects: { ...gateway.rejects },
    invariantViolations,
    conservation: ex.totals(),
    series: seriesOut,
    agentStats: typeof agent.stats === "function" ? agent.stats() : null,
  };
}

module.exports = { runEpisode, buildWorld, AGENT };
