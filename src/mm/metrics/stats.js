"use strict";
const { Rng } = require("../core/rng");

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

function std(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

function percentile(a, p) {
  if (!a.length) return NaN;
  const s = Float64Array.from(a).sort();
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

/** Per-step Sharpe of an equity curve, scaled to the episode (sqrt(N)). */
function episodeSharpe(equity) {
  if (equity.length < 3) return 0;
  const r = [];
  for (let i = 1; i < equity.length; i++) r.push(equity[i] - equity[i - 1]);
  const s = std(r);
  return s > 0 ? (mean(r) / s) * Math.sqrt(r.length) : 0;
}

function maxDrawdown(equity) {
  let peak = -Infinity;
  let mdd = 0;
  for (const e of equity) {
    if (e > peak) peak = e;
    if (peak - e > mdd) mdd = peak - e;
  }
  return mdd;
}

/**
 * Paired bootstrap 95% CI of mean(a_i - b_i). Seeds are paired: same world,
 * same adversaries, different agent — so the difference isolates the agent.
 */
function pairedBootstrapCI(a, b, { iters = 2000, seed = 7 } = {}) {
  const d = a.map((x, i) => x - b[i]);
  const rng = new Rng(seed);
  const ms = [];
  for (let k = 0; k < iters; k++) {
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[rng.int(0, d.length - 1)];
    ms.push(s / d.length);
  }
  const winRate = d.filter((x) => x > 0).length / d.length;
  return { meanDiff: mean(d), lo: percentile(ms, 2.5), hi: percentile(ms, 97.5), winRate };
}

module.exports = { mean, std, percentile, episodeSharpe, maxDrawdown, pairedBootstrapCI };
