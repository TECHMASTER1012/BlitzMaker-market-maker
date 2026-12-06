"use strict";
/**
 * Latent "true value" process for an agricultural commodity lot traded on
 * the BidBlitz exchange, plus the scenario catalogue used for benchmarking.
 *
 * True value V_t (in ticks, float) follows a regime-switching jump-diffusion
 * with mean reversion toward a slowly moving seasonal anchor:
 *
 *   V_{t+1} = V_t + kappa (A_t - V_t) + sigma_{r_t} * eps_t + J_t
 *   r_t   in {calm, stressed}, Markov switching
 *   J_t   ~ Poisson(lambda) jumps, size ~ N(mu_J * bias, s_J)
 *   A_t   = base * (1 + seasonalAmp * sin(2 pi t / seasonLen))
 *
 * Nobody but informed agents sees V_t. The public (background liquidity)
 * learns it with a lag; the market maker only ever sees the order book.
 *
 * Price unit: 1 tick = Rs 0.50 per quintal. Quantity unit: 1 lot = 1 quintal.
 */

const COMMODITIES = {
  WHEAT: { base: 5000, sigma: 1.2, jumpRate: 0.002, jumpSize: 25, kappa: 0.0008, seasonalAmp: 0.01 },
  ONION: { base: 3000, sigma: 2.4, jumpRate: 0.006, jumpSize: 55, kappa: 0.0005, seasonalAmp: 0.03 },
  MANGO: { base: 8000, sigma: 2.0, jumpRate: 0.004, jumpSize: 40, kappa: 0.0006, seasonalAmp: 0.02 },
};

class FundamentalProcess {
  constructor(rng, params, opts = {}) {
    this.rng = rng;
    this.p = params;
    this.V = params.base;
    this.regime = "calm";
    this.t = 0;
    this.stressProb = opts.stressProb ?? 0.002; // calm -> stressed
    this.calmProb = opts.calmProb ?? 0.02; // stressed -> calm
    this.stressMult = opts.stressMult ?? 2.5;
    this.jumpBias = opts.jumpBias ?? 0; // >0 biases jumps up (e.g. monsoon failure)
    this.jumpRateMult = opts.jumpRateMult ?? 1;
    this.jumpSizeMult = opts.jumpSizeMult ?? 1;
    this.seasonLen = opts.seasonLen ?? 4000;
    this.lastJump = 0;
  }

  step() {
    const { p, rng } = this;
    this.t += 1;
    if (this.regime === "calm" && rng.bernoulli(this.stressProb)) this.regime = "stressed";
    else if (this.regime === "stressed" && rng.bernoulli(this.calmProb)) this.regime = "calm";
    const sigma = p.sigma * (this.regime === "stressed" ? this.stressMult : 1);
    const anchor = p.base * (1 + p.seasonalAmp * Math.sin((2 * Math.PI * this.t) / this.seasonLen));
    let dV = p.kappa * (anchor - this.V) + sigma * rng.normal();
    this.lastJump = 0;
    const lam = p.jumpRate * this.jumpRateMult * (this.regime === "stressed" ? 2 : 1);
    if (rng.bernoulli(lam)) {
      const sign = this.jumpBias !== 0 ? (rng.bernoulli(0.5 + 0.5 * this.jumpBias) ? 1 : -1) : rng.bernoulli(0.5) ? 1 : -1;
      const size = Math.abs(p.jumpSize * this.jumpSizeMult * (1 + 0.35 * rng.normal()));
      this.lastJump = sign * size;
      dV += this.lastJump;
    }
    this.V = Math.max(p.base * 0.2, this.V + dV);
    return this.V;
  }
}

/**
 * Scenario catalogue. `tuning: true` scenarios were used (with seeds from
 * TUNING_SEEDS only) when choosing agent hyper-parameters; the others are
 * held out and only ever evaluated, to check generalisation.
 */
const SCENARIOS = {
  calm_wheat: {
    commodity: "WHEAT",
    tuning: true,
    desc: "Low-vol wheat, mostly uninformed flow",
    mix: { noiseRate: 0.6, informedProb: 0.05, lp: 3 },
  },
  volatile_onion: {
    commodity: "ONION",
    tuning: true,
    desc: "High-vol onion with frequent price shocks",
    fundamental: { stressProb: 0.004 },
    mix: { noiseRate: 0.7, informedProb: 0.12, lp: 3 },
  },
  toxic_flow: {
    commodity: "MANGO",
    tuning: true,
    desc: "Heavy informed + stealth (order-splitting) informed flow",
    mix: { noiseRate: 0.5, informedProb: 0.3, stealth: true, lp: 3 },
  },
  latency_sniper: {
    commodity: "ONION",
    tuning: false,
    desc: "Latency arbitrageur picks off stale quotes right after jumps",
    fundamental: { jumpRateMult: 2 },
    mix: { noiseRate: 0.6, informedProb: 0.08, sniper: { fastProb: 0.7 }, lp: 3 },
  },
  spoofing: {
    commodity: "WHEAT",
    tuning: false,
    desc: "Layering/spoofing agent fakes book pressure, then trades the other way",
    mix: { noiseRate: 0.6, informedProb: 0.05, spoofer: true, lp: 3 },
  },
  harvest_shock: {
    commodity: "ONION",
    tuning: false,
    desc: "Monsoon failure: clustered, one-directional large jumps",
    fundamental: { jumpBias: 0.9, jumpRateMult: 2.5, jumpSizeMult: 1.5, stressProb: 0.01 },
    mix: { noiseRate: 0.6, informedProb: 0.15, lp: 3 },
  },
  bumper_harvest: {
    commodity: "ONION",
    tuning: false,
    desc: "Bumper crop: clustered, one-directional large DOWNWARD jumps (mirror of harvest_shock)",
    fundamental: { jumpBias: -0.9, jumpRateMult: 2.5, jumpSizeMult: 1.5, stressProb: 0.01 },
    mix: { noiseRate: 0.6, informedProb: 0.15, lp: 3 },
  },
  momentum_ignition: {
    commodity: "MANGO",
    tuning: false,
    desc: "Manipulator pushes price + MM inventory one way, then dumps",
    mix: { noiseRate: 0.6, informedProb: 0.05, ignition: true, lp: 3 },
  },
  mixed_adversarial: {
    commodity: "ONION",
    tuning: false,
    desc: "Everything at once + a competing market maker (tournament-like)",
    fundamental: { jumpRateMult: 1.5 },
    mix: {
      noiseRate: 0.6,
      informedProb: 0.15,
      stealth: true,
      sniper: { fastProb: 0.5 },
      spoofer: true,
      ignition: true,
      competitor: true,
      lp: 3,
    },
  },
};

const TUNING_SEEDS = [9001, 9002, 9003, 9004];

module.exports = { FundamentalProcess, COMMODITIES, SCENARIOS, TUNING_SEEDS };
