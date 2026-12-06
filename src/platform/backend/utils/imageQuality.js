const sharp = require("sharp");

/**
 * Image-Based Quality Estimation - MVP heuristic version.
 *
 * This is a real, working pixel-analysis pipeline (not a placeholder that
 * returns a random number), but it is intentionally simple: it scores a
 * product photo using resolution, brightness, and contrast/sharpness proxies
 * that correlate loosely with "clean, well-lit, in-focus produce photo".
 *
 * It is NOT a trained freshness/ripeness classifier. Swapping this out for a
 * real CNN (e.g. served from a small Python/TF-Serving microservice, or a
 * cloud vision API fine-tuned on labelled produce-quality photos) is the
 * natural next step - see README "Intelligent features" section. The output
 * shape (0-100 score + suggestedPriceMultiplier) is designed so that swap
 * would not require any changes to the caller (productController).
 *
 * @param {string} filePath absolute path to the uploaded image on disk
 * @returns {Promise<{score:number, suggestedPriceMultiplier:number, details:object}>}
 */
async function estimateImageQuality(filePath) {
  const image = sharp(filePath);
  const meta = await image.metadata();
  const stats = await image.stats();

  // --- 1. Resolution score: rewards clear, reasonably high-res photos -------
  const pixels = (meta.width || 0) * (meta.height || 0);
  const resolutionScore = clamp(mapRange(pixels, 150_000, 3_000_000, 0, 100), 0, 100);

  // --- 2. Brightness score: penalizes photos that are too dark or blown out -
  // stats.channels[].mean is 0-255 per channel; average across RGB.
  const channels = stats.channels || [];
  const meanBrightness =
    channels.length > 0
      ? channels.reduce((sum, c) => sum + c.mean, 0) / channels.length
      : 128;
  // Ideal brightness band ~ 90-190 out of 255 for a well-lit product photo.
  const brightnessScore = 100 - clamp(Math.abs(meanBrightness - 140) / 1.4, 0, 100);

  // --- 3. Contrast / sharpness proxy: low stdev often means a flat, blurry,
  // or low-detail image; very high stdev can mean noise, but we don't
  // penalize that as harshly since crisp produce photos are usually high-contrast.
  const meanStdev =
    channels.length > 0
      ? channels.reduce((sum, c) => sum + c.stdev, 0) / channels.length
      : 40;
  const contrastScore = clamp(mapRange(meanStdev, 15, 70, 20, 100), 0, 100);

  const score =
    resolutionScore * 0.25 + brightnessScore * 0.4 + contrastScore * 0.35;

  // Translate score into a gentle price multiplier for the seller's
  // suggested base price: a poor photo -> 0.9x, an excellent one -> 1.12x.
  const suggestedPriceMultiplier = clamp(mapRange(score, 30, 90, 0.9, 1.12), 0.85, 1.15);

  return {
    score: round2(score),
    suggestedPriceMultiplier: round2(suggestedPriceMultiplier),
    details: {
      width: meta.width,
      height: meta.height,
      meanBrightness: round2(meanBrightness),
      meanContrast: round2(meanStdev),
      resolutionScore: round2(resolutionScore),
      brightnessScore: round2(brightnessScore),
      contrastScore: round2(contrastScore),
    },
  };
}

function mapRange(value, inMin, inMax, outMin, outMax) {
  if (inMax === inMin) return outMin;
  const t = (value - inMin) / (inMax - inMin);
  return outMin + clamp(t, 0, 1) * (outMax - outMin);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

module.exports = { estimateImageQuality };
