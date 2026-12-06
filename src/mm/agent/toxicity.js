"use strict";
/**
 * Order-flow toxicity: four complementary signals.
 *
 * 1. VPIN (Easley, López de Prado, O'Hara 2012) — volume-synchronised
 *    probability of informed trading. Trades are bucketed by VOLUME (not
 *    time); VPIN = mean |buyVol - sellVol| / bucketVol over the last n
 *    buckets. We have the true aggressor side from the tape, so no bulk
 *    volume classification error.
 * 2. Kyle's lambda — online regression of the next-step price change on
 *    signed taker flow. Tells us how much one lot of net buying moves value;
 *    the maker shifts its fair value by lambda * recentFlow (it learns from
 *    the informed traders instead of just widening against them).
 * 3. Own-fill markouts — for each of our fills, after `horizon` steps we
 *    measure side * (fair_now - fillPrice). Persistently negative markouts on
 *    one side mean that side is being picked off; that side is widened.
 * 4. Spoof score — large resting liquidity (from others) that vanishes
 *    without trading. When hot, imbalance signals are ignored.
 */
class ToxicityModel {
  constructor({
    bucketVol = 40,
    nBuckets = 15,
    vpinBaseline = 0.3,
    vpinScale = 0.4,
    horizon = 20,
    markoutHalfLife = 40,
    flowHalfLife = 8,
    lambdaHalfLife = 600,
    spoofBigMult = 4,
  } = {}) {
    Object.assign(this, { bucketVol, nBuckets, vpinBaseline, vpinScale, horizon, spoofBigMult });
    this.cur = { buy: 0, sell: 0 };
    this.buckets = [];
    this.vpin = vpinBaseline;
    this.mkLambda = Math.pow(0.5, 1 / markoutHalfLife);
    this.markout = { buy: 0, sell: 0 };
    this.pending = [];
    this.flowLambda = Math.pow(0.5, 1 / flowHalfLife);
    this.flow = 0; // EWMA signed taker volume per step
    this.absFlow = 1;
    this.lamLambda = Math.pow(0.5, 1 / lambdaHalfLife);
    this.cov = 0;
    this.varf = 1;
    this.prevFlow = 0;
    this.kyleLambda = 0;
    this.spoofScore = 0;
    this.spoofEvents = 0;
    this.prevOthers = null;
    this.typicalLevel = 10;
  }

  /** Feed public trades (aggressor-signed). */
  onTrades(trades) {
    let signed = 0;
    let total = 0;
    for (const tr of trades) {
      const s = tr.aggressor === "buy" ? 1 : -1;
      signed += s * tr.qty;
      total += tr.qty;
      let q = tr.qty;
      while (q > 0) {
        const room = this.bucketVol - (this.cur.buy + this.cur.sell);
        const take = Math.min(room, q);
        this.cur[tr.aggressor] += take;
        q -= take;
        if (this.cur.buy + this.cur.sell >= this.bucketVol) {
          this.buckets.push(Math.abs(this.cur.buy - this.cur.sell) / this.bucketVol);
          if (this.buckets.length > this.nBuckets) this.buckets.shift();
          this.cur = { buy: 0, sell: 0 };
          this.vpin = this.buckets.reduce((a, b) => a + b, 0) / this.buckets.length;
        }
      }
    }
    this.flow = this.flowLambda * this.flow + (1 - this.flowLambda) * signed;
    this.absFlow = this.flowLambda * this.absFlow + (1 - this.flowLambda) * total;
    return signed;
  }

  /** Online Kyle-lambda: regress dPrice_t on flow_{t-1}. */
  updateImpact(dPrice, signedFlowNow) {
    if (Number.isFinite(dPrice)) {
      const f = this.prevFlow;
      this.cov = this.lamLambda * this.cov + (1 - this.lamLambda) * f * dPrice;
      this.varf = this.lamLambda * this.varf + (1 - this.lamLambda) * f * f;
      this.kyleLambda = Math.max(0, Math.min(1, this.cov / Math.max(1e-6, this.varf)));
    }
    this.prevFlow = signedFlowNow;
  }

  onOwnFills(fills, step) {
    for (const f of fills) this.pending.push(f);
    this._step = step;
  }

  /** Resolve markouts whose horizon has elapsed, against current fair value. */
  resolveMarkouts(step, fair) {
    if (fair === null) return;
    while (this.pending.length && step - this.pending[0].step >= this.horizon) {
      const f = this.pending.shift();
      const sign = f.side === "buy" ? 1 : -1;
      const m = sign * (fair - f.price);
      this.markout[f.side] = this.mkLambda * this.markout[f.side] + (1 - this.mkLambda) * m;
    }
  }

  /**
   * Spoof detection on OTHERS' depth (own orders removed by caller).
   * othersDepth: Map "side:price" -> qty ; tradedPrices: Set of prices traded this step.
   */
  updateSpoof(othersDepth, tradedPrices) {
    let sum = 0;
    let n = 0;
    for (const q of othersDepth.values()) {
      sum += q;
      n++;
    }
    if (n) this.typicalLevel = 0.99 * this.typicalLevel + 0.01 * (sum / n);
    let event = 0;
    if (this.prevOthers) {
      const big = this.spoofBigMult * this.typicalLevel;
      for (const [key, q] of this.prevOthers) {
        if (q < big) continue;
        const now = othersDepth.get(key) || 0;
        const price = Number(key.slice(key.indexOf(":") + 1));
        if (q - now >= big * 0.75 && !tradedPrices.has(price)) event = 1;
      }
    }
    if (event) this.spoofEvents++;
    this.spoofScore = 0.9 * this.spoofScore + 0.1 * event * 10;
    this.spoofScore = Math.min(1, this.spoofScore);
    this.prevOthers = othersDepth;
  }

  /** Normalised flow in [-1, 1]. */
  flowImbalance() {
    return this.absFlow > 1e-9 ? Math.max(-1, Math.min(1, this.flow / this.absFlow)) : 0;
  }

  /** Composite toxicity in [0, 1]. */
  score(sigma) {
    const v = Math.max(0, Math.min(1, (this.vpin - this.vpinBaseline) / this.vpinScale));
    const worstMk = Math.min(this.markout.buy, this.markout.sell);
    const m = Math.max(0, Math.min(1, -worstMk / (2 + 2 * sigma)));
    return Math.max(0, Math.min(1, 0.6 * v + 0.4 * m));
  }
}

module.exports = { ToxicityModel };
