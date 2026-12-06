"use strict";
/**
 * Online calibration of the fill-intensity curve  lambda(delta) = A * exp(-k * delta)
 * used by the Avellaneda–Stoikov / GLFT quoting model.
 *
 * Each step we measure, for the market orders that arrived, the deepest
 * distance (ticks from the pre-trade mid) they reached on each side. A
 * quote resting at distance delta would have been (at least partly) filled
 * if a sweep reached >= delta. We keep exponentially-decayed counts of
 * "steps with a sweep reaching >= d" for d = 0..maxDepth and fit
 * log lambda(d) = log A - k d by weighted least squares.
 *
 * Bounds on (A, k) keep the closed-form quotes finite even on degenerate
 * data (e.g. no trades yet): that is an explicit invariant tested in tests/.
 */
class IntensityEstimator {
  constructor({ maxDepth = 15, halfLife = 800, A0 = 0.6, k0 = 0.35 } = {}) {
    this.maxDepth = maxDepth;
    this.decay = Math.pow(0.5, 1 / halfLife);
    this.hits = new Float64Array(maxDepth + 1);
    this.steps = 0;
    this.A = A0;
    this.k = k0;
    this.n = 0;
  }

  /** trades: this step's tape; mid: mid BEFORE these trades. */
  update(trades, mid) {
    if (mid === null || !Number.isFinite(mid)) return;
    let up = -1;
    let dn = -1;
    for (const tr of trades) {
      const d = tr.aggressor === "buy" ? tr.price - mid : mid - tr.price;
      if (tr.aggressor === "buy") up = Math.max(up, d);
      else dn = Math.max(dn, d);
    }
    for (let i = 0; i <= this.maxDepth; i++) this.hits[i] *= this.decay;
    this.steps = this.steps * this.decay + 2; // two sides observed per step
    for (const reach of [up, dn]) {
      if (reach < 0) continue;
      const r = Math.min(this.maxDepth, Math.floor(reach));
      for (let i = 0; i <= r; i++) this.hits[i] += 1;
    }
    if (++this.n % 25 === 0) this._fit();
  }

  _fit() {
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let d = 0; d <= this.maxDepth; d++) {
      const h = this.hits[d];
      if (h < 0.5) continue;
      const lam = h / Math.max(1, this.steps);
      const y = Math.log(lam);
      const w = h; // more weight on well-observed depths
      sw += w;
      sx += w * d;
      sy += w * y;
      sxx += w * d * d;
      sxy += w * d * y;
    }
    const den = sw * sxx - sx * sx;
    if (sw < 5 || Math.abs(den) < 1e-9) return;
    const slope = (sw * sxy - sx * sy) / den;
    const icpt = (sy - slope * sx) / sw;
    this.k = Math.max(0.05, Math.min(3, -slope));
    this.A = Math.max(0.02, Math.min(5, Math.exp(icpt)));
  }
}

module.exports = { IntensityEstimator };
