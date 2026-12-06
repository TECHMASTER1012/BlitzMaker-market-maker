const { recommendBid } = require("../utils/bidRecommendation");

// GET /api/ml/recommendation/:productId
async function getBidRecommendation(req, res) {
  try {
    const productId = Number(req.params.productId);
    const recommendation = await recommendBid(productId);
    if (!recommendation) {
      return res.status(404).json({ success: false, message: "Listing not found" });
    }
    res.json({ success: true, recommendation });
  } catch (err) {
    console.error("[ml] recommendation error:", err);
    res.status(500).json({ success: false, message: "Could not compute recommendation" });
  }
}

module.exports = { getBidRecommendation };
