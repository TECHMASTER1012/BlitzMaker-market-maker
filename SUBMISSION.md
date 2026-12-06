**Submission Header:** Problem 3: Adversarial Market-Making Agent
**Candidate Name:** Saksham Mishra
**Institution & Roll Identifier:** Vellore Institute of Technology (VIT) | 23BCT0228
**GitHub Repository Link:** https://github.com/TECHMASTER1012/BlitzMaker-Model-Selection-Rationale-and-Rejected-Alternatives
**Target Commit Hash:** 173346336cd651542bdf33246cf9a2048994fdba

## 1. Problem Definition
A market maker earns the spread but trades against counterparties who know more (informed flow), react faster (snipers) or try to mislead it (spoofers, momentum ignition). The goal is to stay profitable after adverse selection while holding hard risk limits.

## 2. Solution Approach
1. BidBlitz, our agri-auction platform, gets a **continuous exchange** for standard lots.
2. **BlitzMaker** quotes both sides, and users trade against it on the *Live Exchange* page.
3. A benchmark compares it with two baselines across nine adversarial scenarios.

**Trade-offs:** stochastic-control models instead of RL (explainable, no training data, hard to overfit); JavaScript shared with the BidBlitz backend, with zero dependencies; some calm-market volume given up to survive toxic regimes.

## 3. User Interface
`/exchange/:symbol` shows the book (agent quotes highlighted), mid against fair value, toxicity and inventory gauges, the tape, and an order ticket, all live over Socket.IO (`docs/exchange-ui.png`).

## 4. Architecture & Technical Approach
- **Value:** a hidden regime-switching jump-diffusion with seasonal mean reversion. Background liquidity sees it with a lag.
- **Fair value:** a scalar Kalman filter that fuses a microprice (top sizes clipped at 3× typical, to resist spoofing) with size-weighted trades. Innovation gating, plus a persistence re-open for real jumps.
- **Quotes:** GLFT closed form, δ = c₁ ± (2q±1)/2·c₂. There is no terminal-time blow-up. A and k are re-fitted online from sweep depths.
- **Toxicity:** VPIN computed on true aggressor sides, an online Kyle-λ fair-value shift, per-side fill markouts, and a vanished-liquidity spoof score. These drive widening, a *directional* cooldown after sweeps or jumps, and jump-risk size shading.
- **Primitives:** integer ticks and milli-tick cash (exact arithmetic), sorted level arrays, and a seeded RNG (deterministic runs). Rationale: `docs/MODEL_SELECTION.md`.

## 5. Invariants, Concurrency & Edge Conditions
A **RiskGateway**, independent of the strategy, enforces:
- **Worst-case inventory:** `inv + restingBuys + newBuy ≤ L` (and the mirror for sells). Inventory changes only through fills of resting or new orders, so |inv| ≤ L always.
- Size, price-band, throttle and self-cross checks.
- A drawdown kill switch, after which only orders that reduce the position are accepted.

The book is never crossed, uses FIFO within each level and prevents self-trades. Ledger conservation (Σcash = Σinventory = 0) is asserted exactly.

**Tests (35):** book fuzzing; a malicious agent breaching limits during two-way sweeps; crashing agents; NaN, empty, crossed and one-sided books; spoof walls; determinism; and invariants for every scenario × agent.

## 6. Empirical Benchmarks
Setup: Node 22, 12 out-of-sample seeds (tuning used 9001–9004), 4,000 steps, tick = ₹0.50/qtl, taker fee 0.2 tick, rebate 0.1 tick, L = 100.

| Scenario | Blitz − AS (95% CI) | Blitz − Naive |
|---|---|---|
| toxic_flow | +₹4,567 [3,514, 5,523] | +₹9,057 |
| latency_sniper* | +₹4,628 [3,008, 6,110] | +₹9,567 |
| harvest_shock* | +₹33,789 [30,100, 38,020] | +₹40,340 |
| mixed_adversarial* | +₹10,220 [7,070, 13,245] | +₹13,958 |
| momentum_ignition* | **−₹5,838** [−7,919, −4,003] | −₹4,314 |

\*Held-out scenario. In calm markets BlitzMaker makes less raw PnL than the naive maker (₹6.2k vs ₹10.6k) but has a better Sharpe ratio (6.9 vs 3.1) and a 5× smaller drawdown. In the ablation, removing toxicity widening cuts total PnL from ₹33.4k to ₹1.5k. Decision latency: p50 2.6 µs, p99 9.5 µs. There were 0 invariant breaks across 324 episodes.

## 7. Trade-Offs & Scalability
- Level arrays give O(log L) search but O(L) insert, which is fine for shallow books: 4.4M msgs/s at 50 levels per side, 1.36M at 4,000.
- At 10× load the bottlenecks are level `splice`/`indexOf` and the gateway's per-owner scans. Fixes: a tick-indexed ring buffer, linked lists for O(1) cancels, per-owner indices, and one shard per symbol.
- Weaknesses: the first fill in a latency race cannot be avoided, and momentum ignition exploits the directional cooldown. A remediation is to detect sustained aggressor streaks with weak value response.

## 8. AI Assistance Audit Log
_Tools: Claude (Anthropic), used for code generation, test design and documentation; all output reviewed and benchmarked._
- **Bug 1:** the benchmark computed `Math.max(...latencies)` over 384k samples and the call stack overflowed. **Fix:** a linear reduce, with a comment explaining why.
- **Bug 2:** the Avellaneda–Stoikov baseline used the whole episode as T, so γσ²T ≈ 450 ticks and it barely quoted (an unfair comparison). The first "fix" was a magic `×50`. **Fix:** an explicit rolling 50-step horizon, documented as an AS limitation and a reason for choosing GLFT.
- **Bug 3:** the kill-switch test never recorded a peak equity before the drop, so it "passed" the wrong scenario. **Fix:** monitor after the opening fill and assert that the switch has not tripped yet.
