const express = require("express");
const router = express.Router();
const upload = require("../middleware/upload");
const { requireAuth, optionalAuth } = require("../middleware/auth");
const {
  listProducts,
  getProduct,
  getProductBids,
  createProduct,
  deleteProduct,
} = require("../controllers/productController");

router.get("/", optionalAuth, listProducts);
router.get("/:id", optionalAuth, getProduct);
router.get("/:id/bids", getProductBids);
router.post("/", requireAuth, upload.single("image"), createProduct);
router.delete("/:id", requireAuth, deleteProduct);

module.exports = router;
