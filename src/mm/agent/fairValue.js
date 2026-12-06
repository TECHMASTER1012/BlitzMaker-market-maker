"use strict";
/**
 * Fair-value estimation = robust microprice + scalar Kalman filter
 * (local-level model) fusing book and trade observations.
 *
 *   state      x_t = x_{t-1} + w_t,              w_t ~ N(0, Q_t),  Q_t = sigma_t^2
 *   obs (book) m_t = x_t + v_t,                  v_t ~ N(0, R_m)
 *   obs (trd)  p_i = x_t + u_i,                  u_i ~ N(0, R_trade / qty_i)
 *
 * Adversarial hardening:
 *  - Top-of-book sizes are clipped at clipMult x their running typical size
 *    before computing the imbalance, so a 10x "wall" cannot drag the
 *    microprice to the far touch (spoofing defence).
 *  - When the spoof detector is hot, the microprice is blended back to mid
 *    and its measurement noise is inflated.
 *  - Innovation gating (Huber-style): an observation whose innovation exceeds
 *    `gate` standard deviations has its noise inflated proportionally, so a
 *    single wash/print-off-market trade cannot yank the estimate.
 *  - Persistence check: if >= 3 consecutive gated innovations share a sign,
 *    the move is real (a jump, not noise) and P is re-opened so the filter
 *    catches up within a couple of steps instead of lagging for dozens.
 */
class FairValueFilter {
  constructor({ tradeNoise = 3, microNoiseMult = 0.6, gate = 3.5, clipMult = 3, sizeHalfLife = 200 } = {}) {
    Object.assign(this, { tradeNoise, microNoiseMult, gate, clipMult });
    this.x = null;
    this.P = 25;
    this.typicalSize = 8;
    this.sizeLambda = Math.pow(0.5, 1 / sizeHalfLife);
    this.streakSign = 0;
    this.streak = 0;
    this.reopens = 0;
    this.lastMicro = null;
  }

  microprice(bids, asks, spoofScore = 0) {
    if (!bids.length || !asks.length) return null;
    const [b, qbRaw] = bids[0];
    const [a, qaRaw] = asks[0];
    this.typicalSize = this.sizeLambda * this.typicalSize + (1 - this.sizeLambda) * 0.5 * (qbRaw + qaRaw);
    const clip = this.clipMult * Math.max(1, this.typicalSize);
    const qb = Math.min(qbRaw, clip);
    const qa = Math.min(qaRaw, clip);
    const imb = qb / (qb + qa);
    const micro = b + (a - b) * imb;
    const mid = (a + b) / 2;
    const s = Math.max(0, Math.min(1, spoofScore));
    return { micro: (1 - s) * micro + s * mid, mid, spread: a - b };
  }

  _observe(z, R) {
    const innov = z - this.x;
    const S = this.P + R;
    let Reff = R;
    const zsq = (innov * innov) / S;
    if (zsq > this.gate * this.gate) {
      Reff = R * (zsq / (this.gate * this.gate));
      const sign = Math.sign(innov);
      if (sign === this.streakSign) this.streak++;
      else {
        this.streakSign = sign;
        this.streak = 1;
      }
      if (this.streak >= 3) {
        this.P += innov * innov; // re-open: genuine regime move
        this.streak = 0;
        this.reopens++;
        Reff = R;
      }
    } else {
      this.streak = 0;
    }
    const K = this.P / (this.P + Reff);
    this.x += K * innov;
    this.P *= 1 - K;
  }

  /**
   * @returns {number|null} fair value estimate (ticks)
   */
  update({ bids, asks, trades, sigma2, spoofScore = 0 }) {
    const mp = this.microprice(bids, asks, spoofScore);
    this.lastMicro = mp;
    if (this.x === null) {
      if (mp) this.x = mp.micro;
      else if (trades && trades.length) this.x = trades[trades.length - 1].price;
      else return null;
      return this.x;
    }
    this.P += Math.max(0.05, sigma2);
    if (mp) {
      const half = mp.spread / 2;
      const R = this.microNoiseMult * half * half * (1 + 4 * spoofScore) + 0.25;
      this._observe(mp.micro, R);
    }
    if (trades) {
      for (const tr of trades) {
        if (!Number.isFinite(tr.price) || tr.qty <= 0) continue;
        this._observe(tr.price, (this.tradeNoise * this.tradeNoise) / Math.sqrt(tr.qty));
      }
    }
    return this.x;
  }
}

module.exports = { FairValueFilter };
