require("dotenv").config();
const path = require("path");
const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");

const { pool, testConnection } = require("./config/db");
const { startAuctionScheduler } = require("./utils/scheduler");

const authRoutes = require("./routes/authRoutes");
const productRoutes = require("./routes/productRoutes");
const bidRoutes = require("./routes/bidRoutes");
const accountRoutes = require("./routes/accountRoutes");
const mlRoutes = require("./routes/mlRoutes");
const marketRoutes = require("./routes/marketRoutes");
const { LiveMarket } = require("./market/liveMarket");

const app = express();
const server = http.createServer(app);

const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:3000";

const io = new Server(server, {
  cors: { origin: CLIENT_ORIGIN, methods: ["GET", "POST", "DELETE"] },
});

// Buyers join a "product:<id>" room to receive live bid/close events for the
// auction they're viewing, and leave it when they navigate away.
io.on("connection", (socket) => {
  socket.on("joinProduct", (productId) => socket.join(`product:${productId}`));
  socket.on("leaveProduct", (productId) => socket.leave(`product:${productId}`));
  // Live Exchange: watch a commodity's order book + market-maker telemetry
  socket.on("joinMarket", (symbol) => socket.join(`market:${String(symbol).toUpperCase()}`));
  socket.on("leaveMarket", (symbol) => socket.leave(`market:${String(symbol).toUpperCase()}`));
});

// Continuous-trading venue with the BlitzMaker market-making agent (Yubi Problem 3).
const liveMarket = new LiveMarket({ io, intervalMs: Number(process.env.MARKET_TICK_MS || 400) });

app.use(cors({ origin: CLIENT_ORIGIN, methods: ["GET", "POST", "DELETE"] }));
app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

app.get("/", (req, res) => res.send("BidBlitz API is running."));
app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ success: true, status: "ok" });
  } catch (err) {
    res.status(500).json({ success: false, status: "db_unreachable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/products/:id/bids", bidRoutes(io));
app.use("/api/account", accountRoutes);
app.use("/api/ml", mlRoutes);
app.use("/api/market", marketRoutes(liveMarket));

// 404 + error handlers
app.use((req, res) => res.status(404).json({ success: false, message: "Not found" }));
app.use((err, req, res, next) => {
  console.error("[unhandled]", err);
  res.status(err.status || 500).json({ success: false, message: err.message || "Server error" });
});

const PORT = process.env.PORT || 5000;

async function start() {
  await testConnection();
  startAuctionScheduler(io);
  liveMarket.start();
  server.listen(PORT, () => console.log(`[server] BidBlitz API listening on port ${PORT}`));
}

start();
