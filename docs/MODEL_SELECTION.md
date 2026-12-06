# BlitzMaker: Model Selection, Rationale and Rejected Alternatives

*Yubi Engineering Campus Challenge, Problem 3 (Adversarial Market-Making Agent), BidBlitz project*

## 1. Context: where the market maker sits in BidBlitz

BidBlitz is a real-time auction platform for agricultural produce. In an auction, the price is discovered **once per lot** by competing buyers. Problem 3 needs something different: a **continuous market** in which a market maker always shows a buy price and a sell price for standardised lots (wheat, onion and mango, quoted per quintal).

We therefore added a Live Exchange to BidBlitz:

- **Engine:** an order book, a settlement ledger and a risk gateway in `src/mm/core`.
- **Agent:** the market-making agent, BlitzMaker, in `src/mm/agent`.
- **Integration:** the platform's Express and Socket.IO server runs the venue. Registered BidBlitz users can trade against the agent from the React UI.

Agricultural markets are a good stress test for an adversarial market maker:

- Prices move in **jumps**: monsoon failure, export bans and bumper harvests.
- **Informed traders** exist: large traders and processors with crop intelligence.
- **Manipulation** has history: onion hoarding and the like.

The simulator models all three.

## 2. Design principles

1. **The agent sees only what a real participant sees:** anonymous book depth, the public tape, its own fills and its own position. It never sees true value.
2. **Hard safety comes from structure, not from the strategy.** Limits live in a separate gateway with provable invariants. They are never just a penalty term in an objective.
3. **Every model must be explainable in a live defence.** Each output can be traced to a formula and a parameter.
4. **Avoid overfitting.** Hyper-parameters were tuned only on three "tuning" scenarios with seeds 9001–9004. The evaluation uses seeds 1–12 and six held-out adversarial scenarios.
5. **Zero dependencies and determinism.** The same seed produces a bit-identical result.

## 3. Component-by-component choices

### 3.1 Quoting model: GLFT (Guéant–Lehalle–Fernandez-Tapia, 2013)

**Used.** These are the closed-form asymptotic optimal quotes for an inventory-averse maker whose fills arrive as Poisson events with intensity λ(δ) = A·e^(−kδ):

- c₁ = (1/γ)·ln(1 + γ/k)
- c₂ = √(σ²γ / (2kA) · (1 + γ/k)^(1 + k/γ))
- δ_bid = c₁ + (2q + 1)/2 · c₂
- δ_ask = c₁ − (2q − 1)/2 · c₂

Here q is inventory measured in units of the quote size.

**Why.**

- It models inventory risk explicitly: a long book quotes lower on both sides.
- It is closed-form, so a decision takes microseconds (p99 9.5 µs).
- It has **no terminal time**, which suits a venue that runs continuously and an open-ended tournament.
- Each term has a clear meaning in a defence:
  - c₁ is the competition and fill-probability term.
  - c₂ is the inventory-risk term.

| Alternative | Problem with it |
|---|---|
| **Fixed symmetric spread** (our *Naive* baseline) | Ignores inventory and information. In the benchmark it sits at its 100-lot limit, has the worst drawdowns, and loses ₹7k–₹26k per episode in every toxic or jump scenario. It looks good only in calm markets, and there it is simply being paid for unlimited inventory risk (Sharpe 3.1 vs 6.9). |
| **Avellaneda–Stoikov (2008), finite horizon** (our *AS* baseline) | Needs a terminal time T. With T set to the whole episode, γσ²(T−t) ≈ 450 ticks and the model barely quotes. With a short rolling horizon, the spread pulses artificially as each window ends. It also has no notion of toxicity: it loses money in toxic_flow (−₹2,949) and in mixed_adversarial (−₹12,870). |
| **Ho–Stoll (1981) dealer model** | Has the right intuition (inventory-dependent pricing) but is single-period and gives no fill-intensity calibration. GLFT is effectively its modern continuous-time successor. |
| **Reinforcement learning (DQN/PPO/SAC)** | Needs millions of episodes from a simulator, so it learns *our simulator's* quirks. That is exactly the "over-fitted solution" the challenge disqualifies. It has no hard guarantees: limits become reward penalties, which can be breached. It is hard to defend live ("why did it quote that?"). And it is non-stationary against adaptive opponents in a head-to-head tournament. |
| **Cartea–Jaimungal models with alpha signals** | Elegant, but they need a calibrated drift or alpha process and solve an HJB equation numerically. We get most of the benefit more simply by shifting fair value with an online Kyle-λ term (§3.4). |
| **Queue-reactive / full LOB models** (Huang–Lehalle–Rosenbaum) | Need level-3 (order-by-order) data to calibrate. The tournament feed is anonymous depth, so the extra structure cannot be estimated reliably. |

### 3.2 Fair value: robust microprice + scalar Kalman filter

**Used.** The model is a local-level state-space model, x_t = x_{t−1} + w_t. It has two kinds of observation:

- a **microprice**, with top-of-book sizes clipped at 3× their running typical size;
- **trade prices**, each with noise variance ∝ 1/√qty.

On top of the basic filter there are three hardening steps:

- **Huber-style gating:** an observation with a large innovation is down-weighted rather than trusted.
- **Persistence re-open:** if the gated innovations keep the same sign for three steps, the move is treated as real and the covariance is re-opened. The filter then catches a genuine jump within a few steps (a test asserts at most 8).
- **Spoof blend:** when the spoof detector is hot, the microprice is blended back toward the mid.

Our own orders are removed from the book before any of this, so our quotes never feed our own fair value.

**Why.**

- It is optimal for a random walk observed with noise.
- Book and trade information combine naturally.
- It costs O(1) per observation.
- Its noise terms are the natural place to put adversarial robustness.

| Alternative | Problem with it |
|---|---|
| **Mid price** | Throws away the information in queue imbalance and suffers bid-ask bounce. It is also self-referential if our own quotes form the touch, which is a weakness of both baselines. |
| **Raw microprice** (size-weighted) | Spoofable by design: a 100× wall moves it about 5 ticks. A unit test shows the clipped version moves less than 3.5 ticks under the same wall. |
| **Last trade price** | Noisy, and manipulable with tiny prints. |
| **VWAP / moving averages** | Lag by construction. After a jump they quote stale prices for exactly the period in which snipers are active. |
| **Stoikov's (2018) Markov micro-price** | Theoretically nicer, but it needs a large history of imbalance-state transitions per instrument. It is not robust on a cold start or under regime change. |
| **Particle filters / LSTMs** | Heavier, higher-latency and opaque. A particle filter is only worth it if the noise is strongly non-Gaussian, and gating already handles that. An LSTM needs training data that does not exist for a new venue. |

### 3.3 Volatility: robust EWMA with a jump/diffusion split

**Used.**

- An EWMA of per-step mid changes, with each change **winsorised at ±3σ**. This is the diffusive volatility.
- A separate jump detector: a move larger than 5σ (and at least 4 ticks) counts as a jump.
- Running estimates of jump frequency and mean jump size.

**Why.** Jumps and diffusion carry different risks:

- Diffusion sets the inventory term c₂.
- Jumps set the latency-race loss, which drives jump-risk sizing and the directional cooldown.

| Alternative | Problem with it |
|---|---|
| **Plain EWMA** | One 55-tick onion shock inflates σ for hundreds of steps. Spreads then stay absurdly wide long after the event, a test of which is in `agent.test.js`. |
| **GARCH(1,1)** | Online maximum-likelihood fitting is fragile on short, jumpy samples, and the model assumes no jumps. In practice it gives little over a robust EWMA here. |
| **Rolling-window realised variance** | Has a hard lag and a cliff effect when the jump leaves the window. |
| **Range-based estimators** (Parkinson, Garman–Klass) | Need OHLC bars, but we make decisions tick by tick. |

### 3.4 Toxicity: four complementary signals

| Signal | What it catches | Why a single signal is not enough |
|---|---|---|
| **VPIN** (Easley, López de Prado, O'Hara 2012). It is computed on **true aggressor sides** in volume buckets of 40 lots. | One-sided order flow, including order-split "stealth" informed trading | VPIN has well-known critiques (Andersen & Bondarenko 2014): it co-moves with volume and volatility and is a weak stand-alone predictor. We use it only as one input, and we avoid its classification error by using the tape's aggressor flag. |
| **Kyle's λ** (Kyle 1985), estimated online by regressing Δprice on lagged signed flow | *How much* value moves per lot of net flow. Fair value is shifted by λ·flow, so the agent **learns from informed traders** instead of only running from them. | On its own it reacts after the fact. It is bounded at 3σ + 5 ticks to avoid being gamed. |
| **Per-side fill markouts**: side × (fair_{t+20} − fill price) | Whether *our* fills on a given side are being picked off. This is the most direct measure of adverse selection. | Markouts are slow (they wait for the horizon) and need fills. They work best together with the faster flow signals. |
| **Spoof score**: large resting liquidity from others that vanishes without trading | Layering and spoofing walls | Used only to stop trusting book imbalance. It never widens quotes on its own. |

These signals drive the following defences:

- **Composite widening:** toxicity widening plus side-specific markout widening.
- **Flow guard:** widening on the side opposite one-way flow, with a deadband so that noise does not trigger it.
- **Directional cooldown:** after a sweep or a jump, the side being run over is pushed out by about one typical jump size. The other side keeps quoting and collects the flow.
- **Jump-risk size shading:** quote size scales down when expected jump losses are high.

| Alternative | Problem with it |
|---|---|
| **PIN** (the EKOP structural model) | Needs maximum-likelihood estimation over daily batches. It is numerically unstable (likelihood overflow, corner solutions) and far too slow for intraday decisions. |
| **Trade-size filters** ("big = informed") | Defeated by order splitting. Our `StealthInformed` adversary trades 1–3-lot clips precisely to beat them. |
| **Hawkes-process intensity models** | Capture self-excitation well, but online maximum-likelihood estimation of the kernel parameters is expensive and fragile. They are a good next step once there is real data. |
| **Supervised "toxic trade" classifiers** | There are no labels in live trading. Labels created from simulator truth would leak the hidden value and overfit the simulator. |
| **Symmetric widening only** | Wastes the information. After an upward sweep, our bid is the *safe* side, because noise sellers hitting a stale bid hand us inventory that has already gained value. The ablation shows the directional cooldown is worth +₹12k in total PnL. |

### 3.5 Fill-intensity calibration: online exponential fit

**Used.** For each step we record the deepest sweep distance on each side, keep exponentially decayed hit counts at each depth, and fit log λ(δ) = log A − kδ by weighted least squares every 25 steps. Both A and k are clamped to safe bounds.

**Why.** GLFT needs A and k, and k is effectively the competition parameter (how quickly the chance of a fill decays with distance from the mid). It differs across instruments (wheat vs onion) and across regimes. A unit test confirms the fit recovers k = 0.4 to within ±0.08 on synthetic data.

| Alternative | Problem with it |
|---|---|
| **Fixed k** (AS baseline) | Wrong as soon as the competing liquidity changes, for example when a rival market maker arrives. |
| **Non-parametric λ(δ)** | More flexible but noisy at deep levels where fills are rare, and it no longer works with the closed-form solution. |
| **Power-law intensity** | Fits some equity markets better, but has no closed-form optimal-quote solution. The gain does not justify the complexity at our depth range. |

### 3.6 Risk: a structural gateway, not a soft penalty

**Used.** A `RiskGateway` sits between *any* agent and the exchange and enforces six checks:

1. **Worst-case inventory:** inv + resting buys + new buy ≤ L, and the mirror condition for sells. Inventory changes only through fills of resting or new orders, so this guarantees |inventory| ≤ L at every instant.
2. Order size.
3. Price band.
4. Message throttle.
5. No self-crossing.
6. A drawdown **kill switch**, after which only orders that reduce the position are accepted.

The agent adds soft layers on top: inventory-skewed sizes, and an unwind mode at 80% of the limit.

**Why.** It is the only design that **proves** the invariant:

- An adversarial fuzz test lets a deliberately malicious agent spam orders that would breach the limit while counterparties sweep both ways. The limit was never breached.
- No inventory breach occurred in any of the 324 benchmark episodes.

| Alternative | Problem with it |
|---|---|
| **Penalty term in the objective** (RL or optimisation) | Makes breaches unlikely, not impossible. |
| **Checking only current inventory** | Misses resting orders: several resting bids can all fill in one sweep and blow through the limit. |
| **Post-trade monitoring only** | Detects the breach after the loss. |

### 3.7 Order management: a sticky reconcile

**Used.** Each tick the agent compares the quotes it wants with the orders it already has resting. Identical orders are kept, which preserves queue priority and saves messages. Cancels are emitted before new orders so the gateway sees the freed capacity. Every new quote is POST_ONLY, so the agent never crosses the spread by accident.

**Alternative rejected:** cancelling and replacing everything each tick. That loses queue position, doubles message traffic and runs into exchange throttles.

## 4. Engineering choices

| Choice | Why | Rejected alternatives |
|---|---|---|
| **JavaScript (Node 22), zero dependencies** | Shares one engine with the BidBlitz Express backend. Gives exact reproducibility (the lockfile is trivially pinned) and µs-level decision latency. | **Python + numpy:** the maths is scalar, so numpy adds nothing, and a second runtime would split the codebase. **Rust/C++:** faster, but a separate codebase and FFI work for a sub-10 µs path that is already fast enough. |
| **Integer ticks and milli-tick cash** | Arithmetic is exact, so ledger conservation is asserted with `===`, not with a tolerance. | Floats accumulate drift, and decimal libraries are slow. |
| **Sorted level arrays + Map** | Cache-friendly and simple for shallow books: 4.4M msgs/s at 50 levels per side. | Red-black trees or skip lists win only with deep books. That is the remediation planned for 10× scale, together with a tick-indexed ring buffer. |
| **Seeded mulberry32 RNG with forked streams** | Bit-identical runs. Adding a trader does not change the randomness the other traders see. | `Math.random()` is not reproducible. |

## 5. How the choices were validated

- **Out-of-sample protocol.** Tuning used only `calm_wheat`, `volatile_onion` and `toxic_flow` with seeds 9001–9004. Every reported number uses seeds 1–12. Six scenarios were held out entirely: sniper, spoofing, harvest_shock, bumper_harvest, momentum_ignition and mixed.
- **Paired comparison.** Each seed fixes the world, so BlitzMaker and the baselines face identical value paths and identical adversaries. Differences are reported with 95% bootstrap confidence intervals.
- **Ablation.** One defence is removed at a time. Total PnL across scenarios falls when each of these is removed:

| Defence removed | Total PnL falls from ₹33.4k to |
|---|---|
| Toxicity widening | ₹1.5k |
| Directional cooldown | ₹21.5k |
| Jump-risk sizing | ₹26.0k |

  The flow guard and the Kyle-λ shift each add about ₹1k. That is within noise, and we report it honestly.
- **Symmetry check.** The harvest_shock profit (upward jumps) could have been directional luck. The mirrored **bumper_harvest** scenario (downward jumps) also profits, by +₹26.7k vs AS, so the gain comes from the defence and not from the trend.

## 6. Known limitations (stated up front)

1. **Calm markets.** The naive maker makes more raw PnL (₹10.6k vs ₹6.2k) because it uses its whole inventory limit. Per unit of risk BlitzMaker is better (Sharpe 6.9 vs 3.1, drawdown ₹496 vs ₹2,462). A competition scored on raw PnL alone may reward more aggression, and `spreadScale` and `baseSize` are the knobs for that.
2. **Momentum ignition.** We lose to AS here (−₹5.8k, CI [−₹7.9k, −₹4.0k]). The directional cooldown leans *with* the manipulator's push and is then caught by the dump. The planned fix is to flag sustained one-way aggression that the value estimate does not confirm (a weak Kyle-λ response) and switch the cooldown to symmetric.
3. **The latency race.** The first fill after a jump cannot be prevented by any quoting logic. It can only be made cheaper with smaller size, which is what jump-risk sizing does, or with lower latency.
4. **Simulator risk.** The adversaries are our own models. We mitigate this with held-out scenarios and a transport-agnostic adapter for the live tournament, but real opponents will find behaviours we did not simulate.

## 7. References

- Avellaneda, M. & Stoikov, S. (2008). High-frequency trading in a limit order book. *Quantitative Finance*.
- Guéant, O., Lehalle, C.-A. & Fernandez-Tapia, J. (2013). Dealing with the inventory risk: a solution to the market making problem. *Mathematics and Financial Economics*.
- Ho, T. & Stoll, H. (1981). Optimal dealer pricing under transactions and return uncertainty. *Journal of Financial Economics*.
- Glosten, L. & Milgrom, P. (1985). Bid, ask and transaction prices in a specialist market with heterogeneously informed traders. *Journal of Financial Economics*.
- Kyle, A. S. (1985). Continuous auctions and insider trading. *Econometrica*.
- Easley, D., López de Prado, M. & O'Hara, M. (2012). Flow toxicity and liquidity in a high-frequency world. *Review of Financial Studies*.
- Andersen, T. & Bondarenko, O. (2014). VPIN and the flash crash. *Journal of Financial Markets*.
- Cont, R., Kukanov, A. & Stoikov, S. (2014). The price impact of order book events. *Journal of Financial Econometrics*.
- Stoikov, S. (2018). The micro-price: a high-frequency estimator of future prices. *Quantitative Finance*.
- Budish, E., Cramton, P. & Shim, J. (2015). The high-frequency trading arms race. *Quarterly Journal of Economics*.
- Cartea, Á., Jaimungal, S. & Penalva, J. (2015). *Algorithmic and High-Frequency Trading*. Cambridge University Press.
