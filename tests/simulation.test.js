"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runEpisode } = require("../src/mm/sim/simulator");
const { SCENARIOS } = require("../src/mm/sim/market");
const { BlitzMaker } = require("../src/mm/agent/blitzMaker");
const { NaiveMM, AvellanedaStoikovMM } = require("../src/mm/baselines");

const AGENTS = { blitz: (c) => new BlitzMaker(c), naive: (c) => new NaiveMM(c), as: (c) => new AvellanedaStoikovMM(c) };

test("system invariants hold in every scenario for every agent (end-to-end)", () => {
  for (const scenario of Object.keys(SCENARIOS)) {
    for (const [name, makeAgent] of Object.entries(AGENTS)) {
      for (const seed of [101, 202]) {
        const r = runEpisode({ scenario, seed, steps: 1000, makeAgent });
        const tag = `${scenario}/${name}/${seed}`;
        assert.equal(r.invariantViolations, 0, `${tag}: violations`);
        assert.ok(r.maxAbsInv <= 100, `${tag}: inventory ${r.maxAbsInv}`);
        assert.deepEqual(r.conservation, { cash: 0, inventory: 0 }, `${tag}: ledger`);
        assert.ok(Number.isFinite(r.pnlRupees), `${tag}: pnl`);
      }
    }
  }
});

test("determinism: same scenario + seed => bit-identical outcome", () => {
  const a = runEpisode({ scenario: "mixed_adversarial", seed: 42, steps: 1500, makeAgent: AGENTS.blitz });
  const b = runEpisode({ scenario: "mixed_adversarial", seed: 42, steps: 1500, makeAgent: AGENTS.blitz });
  assert.equal(a.pnlRupees, b.pnlRupees);
  assert.equal(a.fills, b.fills);
  assert.deepEqual(a.invSeries, b.invSeries);
  const c = runEpisode({ scenario: "mixed_adversarial", seed: 43, steps: 1500, makeAgent: AGENTS.blitz });
  assert.notEqual(a.pnlRupees, c.pnlRupees);
});

test("kill switch end-to-end: after tripping, |inventory| never grows", () => {
  let killedAt = null;
  let invAtKill = null;
  let maxAfter = 0;
  const r = runEpisode({
    scenario: "harvest_shock",
    seed: 5,
    steps: 2000,
    makeAgent: AGENTS.naive, // the naive maker reliably blows through a tight limit
    risk: { maxDrawdownTicks: 2000 },
    onStep: ({ t, ex, gateway }) => {
      const inv = Math.abs(ex.position("MM").inventory);
      if (gateway.killed && killedAt === null) {
        killedAt = t;
        invAtKill = inv;
      }
      if (killedAt !== null) maxAfter = Math.max(maxAfter, inv);
    },
  });
  assert.equal(r.killed, true);
  assert.ok(maxAfter <= invAtKill, `inventory grew after kill: ${invAtKill} -> ${maxAfter}`);
});

test("a crashing agent is contained: exceptions become cancel-all, simulation survives", () => {
  let n = 0;
  const r = runEpisode({
    scenario: "calm_wheat",
    seed: 1,
    steps: 300,
    makeAgent: () => ({
      onTick() {
        if (++n % 7 === 0) throw new Error("boom");
        return [{ type: "place", side: "buy", price: 1, qty: 1 }];
      },
    }),
  });
  assert.ok(r.invariantViolations > 0); // faults are counted, not hidden
  assert.deepEqual(r.conservation, { cash: 0, inventory: 0 });
});

test("adversarial regression: BlitzMaker beats both baselines under toxic flow and sniping (fixed OOS seeds)", () => {
  for (const scenario of ["toxic_flow", "latency_sniper", "mixed_adversarial"]) {
    const pnl = {};
    for (const [name, makeAgent] of Object.entries(AGENTS)) {
      pnl[name] = [11, 12, 13].map((seed) => runEpisode({ scenario, seed, steps: 2500, makeAgent }).pnlRupees).reduce((a, b) => a + b, 0);
    }
    assert.ok(pnl.blitz > pnl.as && pnl.blitz > pnl.naive, `${scenario}: ${JSON.stringify(pnl)}`);
  }
});
