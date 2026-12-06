"use strict";
/**
 * Robust EWMA volatility + jump detector on per-step mid changes.
 *
 * - Diffusive variance uses returns winsorised at +-clipZ sigma, so one jump
 *   does not inflate sigma for hundreds of steps (a plain EWMA would, and
 *   then the maker would quote absurdly wide long after the shock).
 * - A move larger than jumpZ sigma (and at least minJumpTicks) is flagged as
 *   a jump; jump frequency and mean absolute size are tracked separately.
 *   This split (diffusion vs jumps) mirrors bipower-variation estimators.
 */
class VolatilityEstimator {
  constructor({ halfLife = 60, jumpZ = 5, clipZ = 3, minJumpTicks = 4, init = 1.5, floor = 0.25 } = {}) {
    this.lambda = Math.pow(0.5, 1 / halfLife);
    this.var = init * init;
    Object.assign(this, { jumpZ, clipZ, minJumpTicks, floor });
    this.jumpRate = 0.003;
    this.jumpSize = 20;
    this.lastJump = 0;
    this.n = 0;
  }

  sigma() {
    return Math.max(this.floor, Math.sqrt(this.var));
  }

  /** @param {number} dx change in reference price this step (ticks). Returns true if a jump was detected. */
  update(dx) {
    if (!Number.isFinite(dx)) return false;
    this.n++;
    const s = this.sigma();
    const isJump = Math.abs(dx) > this.jumpZ * s && Math.abs(dx) >= this.minJumpTicks;
    const clipped = Math.max(-this.clipZ * s, Math.min(this.clipZ * s, dx));
    this.var = this.lambda * this.var + (1 - this.lambda) * clipped * clipped;
    const lj = 0.998;
    this.jumpRate = lj * this.jumpRate + (1 - lj) * (isJump ? 1 : 0);
    if (isJump) {
      this.jumpSize = 0.9 * this.jumpSize + 0.1 * Math.abs(dx);
      this.lastJump = dx;
    }
    return isJump;
  }
}

module.exports = { VolatilityEstimator };
