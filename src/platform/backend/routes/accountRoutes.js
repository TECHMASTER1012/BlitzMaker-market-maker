const express = require("express");
const router = express.Router();
const { requireAuth } = require("../middleware/auth");
const { getMyAccount } = require("../controllers/accountController");

router.get("/me", requireAuth, getMyAccount);

module.exports = router;
