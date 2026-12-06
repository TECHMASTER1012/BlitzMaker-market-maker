"use strict";
/**
 * Hyper-parameter selection for BlitzMaker.
 *
 * Anti-overfitting protocol:
 *  - ONLY scenarios flagged `tuning: true` and ONLY TUNING_SEEDS are used.
 *  - Benchmark seeds (1..N) and the held-out adversarial scenarios
 *    (latency_sniper, spoofing, harvest_shock, momentum_ignition,
 *    mixed_adversarial) are never seen here.
 *  - Objective is risk-adjusted: mean PnL minus half its std across seeds,
 *    summed over tuning scenarios.
 *
 * Usage: node src/bench/tune.js   (prints the best configs; ~20 s)
 */
const { runEpisode } = require("../mm/sim/simulator");
const { SCENARIOS, TUNING_SEEDS } = require("../mm/sim/market");
const { BlitzMaker } = require("../mm/agent/blitzMaker");
const { mean, std } = require("../mm/metrics/stats");

const GRID = {
  spreadScale: [0.5, 0.7, 0.85, 1],
  toxWiden: [3, 6],
  hitSideJumpMult: [0.3, 0.6, 1.0],
  gamma: [0.05, 0.15],
};

function* product(grid) {
  const keys = Object.keys(grid);
  const idx = keys.map(() => 0);
  while (true) {
    const cfg = {};
    keys.forEach((k, i) => (cfg[k] = grid[k][idx[i]]));
    yield cfg;
    let i = keys.length - 1;
    while (i >= 0 && ++idx[i] === grid[keys[i]].length) idx[i--] = 0;
    if (i < 0) return;
  }
}

function evaluate(cfg, steps = 3000) {
  const scen = Object.keys(SCENARIOS).filter((s) => SCENARIOS[s].tuning);
  let obj = 0;
  const per = {};
  for (const sc of scen) {
    const pnls = TUNING_SEEDS.map((seed) => runEpisode({ scenario: sc, seed, steps, makeAgent: (c) => new BlitzMaker(c, cfg) }).pnlRupees);
    per[sc] = Math.round(mean(pnls));
    obj += mean(pnls) - 0.5 * std(pnls);
  }
  return { obj, per };
}

if (require.main === module) {
  const t0 = Date.now();
  const rows = [];
  for (const cfg of product(GRID)) rows.push({ cfg, ...evaluate(cfg) });
  rows.sort((a, b) => b.obj - a.obj);
  for (const r of rows.slice(0, 8)) console.log(Math.round(r.obj), JSON.stringify(r.cfg), JSON.stringify(r.per));
  console.log(`evaluated ${rows.length} configs in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

module.exports = { evaluate, GRID };
