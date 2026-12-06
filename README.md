# BidBlitz × BlitzMaker: an adversarial market-making agent

**Yubi Engineering Campus Challenge: Problem 3, Adversarial Market-Making Agent**

BidBlitz started as a real-time auction floor for agricultural produce. This
submission adds a **continuous-trading venue** for standard agri lots (wheat,
onion, mango, priced per quintal) and **BlitzMaker**, an automated market maker
that quotes both sides of the book. It earns the spread while defending against
informed traders, latency snipers, spoofers and momentum-ignition manipulators.

```
make run          # ONE COMMAND: docker build + 35 invariant/unit/adversarial tests + full benchmark (~30 s)
```

No Docker? Run `make local`, or `npm start` (Node ≥ 20.11; there are no third-party dependencies).

---

## What's in the box

| Path | What it is |
|---|---|
| `src/mm/core/` | Integer-tick **limit order book** (price-time priority, IOC/GTC/POST_ONLY, self-trade prevention), **exchange** with an exact settlement ledger, **risk gateway** (hard invariants, kill switch), seeded RNG |
| `src/mm/agent/` | **BlitzMaker**: Kalman fair value + spoof-resistant microprice, robust volatility and jump detector, VPIN / Kyle-λ / markout / spoof toxicity model, online fill-intensity calibration, GLFT optimal quoting |
| `src/mm/baselines/` | Naive symmetric maker and classic Avellaneda–Stoikov (the controls) |
| `src/mm/sim/` | Agri-commodity value process (regime-switching jump-diffusion with seasonality) plus 8 adversary types and 9 scenarios |
| `src/mm/adapters/stdio.js` | Transport-agnostic **tournament adapter** (newline-delimited JSON in/out) with client-side risk guard |
| `src/bench/` | `run.js`: out-of-sample benchmark with paired-bootstrap CIs, ablation and latency. `tune.js`: the tuning protocol |
| `src/platform/` | The **BidBlitz app** (Express + Socket.IO + React), extended with a **Live Exchange** page where users trade against BlitzMaker |
| `tests/` | 35 tests: book/ledger/risk invariants under fuzzing and attack, agent edge cases, end-to-end scenario invariants, determinism, adversarial regression |
| `docs/MODEL_SELECTION.md` | Which models were used, why, and what goes wrong with the alternatives |
| `results/` | `BENCHMARK.md` + `benchmark.json` (written by every run) |
| `SUBMISSION.md` | The technical write-up (800 words) |

## Execution flow (one tick)

```
fundamental V_t moves (hidden) ─► latency sniper may act first (jump race)
        │
        ▼  traders + BlitzMaker act in a seeded random order
BlitzMaker.onTick(obs = anonymous depth, public tape, own fills, position)
   1  remove own orders from the book    (no self-referential fair value)
   2  volatility + jump detection         (robust EWMA, jump/diffusion split)
   3  toxicity                            (VPIN, Kyle λ, side markouts, spoof score)
   4  fair value                          (Kalman: clipped microprice + trades, gated)
   5  GLFT quotes                         (inventory skew, calibrated A, k)
   6  defences                            (toxicity widening, directional cooldown, flow guard, jump-risk sizing)
   7  modes                               (unwind near limit / reduce-only after kill)
   8  snap to ticks, never cross, diff against resting orders
        │
        ▼
RiskGateway.execute(actions)   ← hard limits, independent of the strategy
Exchange: match → settle (integer milli-ticks) → tape
```

## Commands

| Command | Does |
|---|---|
| `make run` | Docker build and run (tests + benchmark). Results are written to `./results` |
| `make local` / `npm start` | Same, without Docker |
| `npm test` | Test suite only (~2 s) |
| `npm run bench` / `bench:quick` | Full (12 seeds × 9 scenarios × 3 agents, plus ablation, ~20 s) / quick benchmark |
| `npm run tune` | Re-runs the hyper-parameter grid (tuning scenarios and seeds only) |
| `npm run agent:stdio` | Run BlitzMaker as a JSON-lines process (tournament adapter) |
| `make platform` | Full BidBlitz stack (MySQL + API + React). Open http://localhost:3000/exchange |

### BidBlitz platform without Docker
```bash
cd src/platform/backend && npm ci && JWT_SECRET=dev npm start     # falls back to SQLite when MySQL is absent
cd src/platform/frontend && npm ci && npm start                    # http://localhost:3000/exchange
```
Demo login: `ravi_buyer` / `password123`.

![Live Exchange](docs/exchange-ui.png)

## Headline results (out-of-sample seeds 1–12, 4,000 steps per episode)

| Scenario | BlitzMaker | Avellaneda–Stoikov | Naive |
|---|---|---|---|
| toxic_flow | **₹1,619** | −₹2,949 | −₹7,438 |
| latency_sniper *(held out)* | **−₹4,380** | −₹9,007 | −₹13,946 |
| harvest_shock *(held out)* | **₹14,747** | −₹19,042 | −₹25,593 |
| mixed_adversarial *(held out)* | **−₹2,650** | −₹12,870 | −₹16,607 |
| calm_wheat | ₹6,218 (Sharpe **6.9**) | ₹7,571 (6.5) | ₹10,579 (3.1) |
| momentum_ignition *(held out)* | ₹4,516 | **₹10,354** | ₹8,830 |

The full tables, with 95% CIs, markouts, drawdowns and the ablation, are in
[`results/BENCHMARK.md`](results/BENCHMARK.md). There were 0 invariant breaks
across all 324 benchmark episodes.
