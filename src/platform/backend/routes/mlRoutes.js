const express = require("express");
const router = express.Router();
const { getBidRecommendation } = require("../controllers/mlController");

router.get("/recommendation/:productId", getBidRecommendation);

module.exports = router;
