"use strict";
/**
 * End-to-end benchmark.
 *
 *   node src/bench/run.js [--seeds 12] [--steps 4000] [--quick]
 *
 * For every scenario x out-of-sample seed it runs BlitzMaker and the two
 * baselines in IDENTICAL worlds (same seed => same fundamental path and same
 * adversary randomness), then reports:
 *   PnL, Sharpe, max drawdown, inventory, markouts (adverse selection) at
 *   1/10/50 steps vs TRUE value, quote uptime, paired-bootstrap 95% CI of the
 *   PnL difference vs each baseline, an ablation of BlitzMaker's defences,
 *   and decision-latency percentiles. Writes results/benchmark.json and
 *   results/BENCHMARK.md.
 */
const fs = require("fs");
const path = require("path");
const { runEpisode } = require("../mm/sim/simulator");
const { SCENARIOS } = require("../mm/sim/market");
const { BlitzMaker } = require("../mm/agent/blitzMaker");
const { NaiveMM, AvellanedaStoikovMM } = require("../mm/baselines");
const S = require("../mm/metrics/stats");

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const QUICK = args.includes("--quick");
const N_SEEDS = arg("--seeds", QUICK ? 4 : 12);
const STEPS = arg("--steps", QUICK ? 2000 : 4000);
const SEEDS = Array.from({ length: N_SEEDS }, (_, i) => i + 1); // disjoint from TUNING_SEEDS (9001+)
const OUT = path.join(__dirname, "..", "..", "results");

const AGENTS = {
  BlitzMaker: (c) => new BlitzMaker(c),
  AvellanedaStoikov: (c) => new AvellanedaStoikovMM(c),
  NaiveSymmetric: (c) => new NaiveMM(c),
};

const ABLATIONS = {
  "full model": {},
  "- directional cooldown": { cooldown: 0 },
  "- toxicity widening (VPIN+markout)": { toxWiden: 0, markoutWeight: 0 },
  "- flow guard": { flowGuard: 0 },
  "- Kyle-lambda fair shift": { flowWeight: 0 },
  "- jump-risk sizing": { jumpRiskScale: 0 },
};

function summarise(runs) {
  const pnl = runs.map((r) => r.pnlRupees);
  const sharpe = runs.map((r) => S.episodeSharpe(r.equityTicks));
  const mdd = runs.map((r) => S.maxDrawdown(r.equityTicks) * 0.5);
  return {
    pnlMean: S.mean(pnl),
    pnlStd: S.std(pnl),
    sharpeMean: S.mean(sharpe),
    maxDDMean: S.mean(mdd),
    meanAbsInv: S.mean(runs.map((r) => r.meanAbsInv)),
    maxAbsInv: Math.max(...runs.map((r) => r.maxAbsInv)),
    volume: S.mean(runs.map((r) => r.volume)),
    markout1: S.mean(runs.map((r) => r.markoutTicks.h1)),
    markout10: S.mean(runs.map((r) => r.markoutTicks.h10)),
    markout50: S.mean(runs.map((r) => r.markoutTicks.h50)),
    uptime: S.mean(runs.map((r) => r.quoteUptime)),
    kills: runs.filter((r) => r.killed).length,
    violations: runs.reduce((a, r) => a + r.invariantViolations, 0),
    conservationBreaks: runs.filter((r) => r.conservation.cash !== 0 || r.conservation.inventory !== 0).length,
    pnls: pnl,
  };
}

const fmt = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const rs = (x) => (Number.isFinite(x) ? `${x < 0 ? "-" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");

function main() {
  const t0 = Date.now();
  fs.mkdirSync(OUT, { recursive: true });
  const results = {};
  const latencies = [];
  const env = {
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    seeds: `${SEEDS[0]}..${SEEDS[SEEDS.length - 1]} (out-of-sample; tuning used 9001-9004)`,
    stepsPerEpisode: STEPS,
    tick: "₹0.50 per quintal; 1 lot = 1 quintal",
    fees: "taker 0.2 tick/lot, maker rebate 0.1 tick/lot",
    limits: "max |inventory| 100 lots, max order 25 lots, drawdown kill 40,000 ticks",
  };

  for (const sc of Object.keys(SCENARIOS)) {
    results[sc] = {};
    for (const [name, make] of Object.entries(AGENTS)) {
      const runs = SEEDS.map((seed) => runEpisode({ scenario: sc, seed, steps: STEPS, makeAgent: make }));
      if (name === "BlitzMaker") for (const r of runs) for (const x of r.latencyUs) latencies.push(x);
      results[sc][name] = summarise(runs);
    }
    const b = results[sc].BlitzMaker.pnls;
    results[sc].vsAS = S.pairedBootstrapCI(b, results[sc].AvellanedaStoikov.pnls);
    results[sc].vsNaive = S.pairedBootstrapCI(b, results[sc].NaiveSymmetric.pnls);
    process.stdout.write(`  ${sc} done\n`);
  }

  // ablation (BlitzMaker variants) on all scenarios, same OOS seeds
  const ablSeeds = SEEDS.slice(0, Math.min(SEEDS.length, 8));
  const ablation = {};
  for (const [label, cfg] of Object.entries(ABLATIONS)) {
    ablation[label] = {};
    let tot = 0;
    for (const sc of Object.keys(SCENARIOS)) {
      const p = S.mean(ablSeeds.map((seed) => runEpisode({ scenario: sc, seed, steps: STEPS, makeAgent: (c) => new BlitzMaker(c, cfg) }).pnlRupees));
      ablation[label][sc] = p;
      tot += p;
    }
    ablation[label].total = tot;
  }

  const lat = {
    p50: S.percentile(latencies, 50),
    p90: S.percentile(latencies, 90),
    p99: S.percentile(latencies, 99),
    p999: S.percentile(latencies, 99.9),
    max: latencies.reduce((m, x) => (x > m ? x : m), 0), // NOT Math.max(...arr): overflows the stack at ~10^5 args
    n: latencies.length,
  };
  const wall = (Date.now() - t0) / 1000;
  const totalViol = Object.values(results).reduce(
    (a, r) => a + Object.keys(AGENTS).reduce((x, n) => x + r[n].violations + r[n].conservationBreaks, 0),
    0
  );

  // ---------- markdown report
  const L = [];
  L.push("# BlitzMaker benchmark results", "");
  L.push(`Generated by \`node src/bench/run.js\` in ${wall.toFixed(1)} s. Every number below is reproducible from the seeds listed.`, "");
  L.push("## Environment", "");
  for (const [k, v] of Object.entries(env)) L.push(`- **${k}**: ${v}`);
  L.push("", "## Headline: mean PnL per episode (₹) and episode Sharpe", "");
  L.push("| Scenario | held-out? | BlitzMaker | Avellaneda–Stoikov | Naive symmetric | Blitz − AS, 95% CI | Blitz − Naive, 95% CI |");
  L.push("|---|---|---|---|---|---|---|");
  for (const sc of Object.keys(SCENARIOS)) {
    const r = results[sc];
    const cell = (x) => `${rs(x.pnlMean)} (S ${fmt(x.sharpeMean, 2)})`;
    const ci = (c) => `${rs(c.meanDiff)} [${rs(c.lo)}, ${rs(c.hi)}] win ${fmt(c.winRate * 100)}%`;
    L.push(
      `| ${sc} | ${SCENARIOS[sc].tuning ? "no (tuning scenario)" : "**yes**"} | ${cell(r.BlitzMaker)} | ${cell(r.AvellanedaStoikov)} | ${cell(
        r.NaiveSymmetric
      )} | ${ci(r.vsAS)} | ${ci(r.vsNaive)} |`
    );
  }
  L.push("", "## Risk & adverse selection", "");
  L.push("Markout = side × (true value h steps after fill − fill price), ticks per lot. Negative ⇒ the fill was adversely selected.", "");
  L.push("| Scenario | Agent | Max DD (₹) | mean \\|inv\\| | max \\|inv\\| | volume (lots) | markout h1 / h10 / h50 | 2-sided uptime | kills |");
  L.push("|---|---|---|---|---|---|---|---|---|");
  for (const sc of Object.keys(SCENARIOS)) {
    for (const n of Object.keys(AGENTS)) {
      const x = results[sc][n];
      L.push(
        `| ${sc} | ${n} | ${rs(x.maxDDMean)} | ${fmt(x.meanAbsInv, 1)} | ${x.maxAbsInv} | ${fmt(x.volume)} | ${fmt(x.markout1, 2)} / ${fmt(
          x.markout10,
          2
        )} / ${fmt(x.markout50, 2)} | ${fmt(x.uptime * 100)}% | ${x.kills} |`
      );
    }
  }
  L.push("", `## Ablation (BlitzMaker, mean PnL ₹, seeds ${ablSeeds[0]}..${ablSeeds[ablSeeds.length - 1]})`, "");
  const scs = Object.keys(SCENARIOS);
  L.push(`| Variant | ${scs.join(" | ")} | **total** |`);
  L.push(`|---|${scs.map(() => "---").join("|")}|---|`);
  for (const [label, row] of Object.entries(ablation)) L.push(`| ${label} | ${scs.map((s) => rs(row[s])).join(" | ")} | **${rs(row.total)}** |`);
  L.push("", "## Decision latency (BlitzMaker.onTick, in-process)", "");
  L.push(`p50 ${fmt(lat.p50, 1)} µs · p90 ${fmt(lat.p90, 1)} µs · p99 ${fmt(lat.p99, 1)} µs · p99.9 ${fmt(lat.p999, 1)} µs · max ${fmt(lat.max, 0)} µs over ${lat.n.toLocaleString("en-IN")} decisions`, "");
  L.push("## Invariants during benchmark", "");
  L.push(`Inventory-limit breaches, self-crossed quotes, agent exceptions and ledger conservation breaks across all ${Object.keys(SCENARIOS).length * Object.keys(AGENTS).length * SEEDS.length} episodes: **${totalViol}**`);
  fs.writeFileSync(path.join(OUT, "BENCHMARK.md"), L.join("\n") + "\n");
  for (const sc of Object.keys(results)) for (const n of Object.keys(AGENTS)) delete results[sc][n].pnls;
  fs.writeFileSync(path.join(OUT, "benchmark.json"), JSON.stringify({ env, results, ablation, latencyUs: lat, wallSeconds: wall, invariantBreaks: totalViol }, null, 2));
  console.log(L.join("\n"));
  if (totalViol > 0) {
    console.error(`INVARIANT BREAKS: ${totalViol}`);
    process.exitCode = 1;
  }
}

main();
