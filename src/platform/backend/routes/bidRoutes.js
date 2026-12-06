const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { placeBid } = require("../controllers/bidController");

// Exported as a factory because the bid controller needs the Socket.IO
// server instance (created in server.js) to broadcast live updates.
module.exports = function bidRoutes(io) {
  const router = express.Router({ mergeParams: true });
  router.post("/", requireAuth, placeBid(io));
  return router;
};
