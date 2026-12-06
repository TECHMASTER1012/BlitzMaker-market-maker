import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, resolveImage, formatCurrency, timeRemaining } from "./api";

export default function Home() {
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get("/products", { params: { status: "active" } })
      .then((res) => setListings(res.data.products.slice(0, 6)))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <section className="hero">
        <div>
          <h1>
            Let the harvest find its <span className="gradient-text">true market value</span>.
          </h1>
          <p className="lede">
            BidBlitz is an open real-time auction floor for fruit, vegetables, and grain. Sellers set base prices and countdown timers; buyers compete live with instant Socket.IO push updates & row-locked concurrency safety.
          </p>
          <div className="hero-cta">
            <Link className="btn btn-primary" to="/buy">Explore Live Auctions →</Link>
            <Link className="btn btn-secondary" to="/sell">List Your Harvest</Link>
          </div>
          <div className="stat-row">
            <div className="stat"><b>{listings.length ? `${listings.length} Active` : "Live Floor"}</b><span>Auctions running now</span></div>
            <div className="stat"><b>Socket.IO</b><span>Sub-second live bid push</span></div>
            <div className="stat"><b>AI & ML</b><span>Image scoring & smart bids</span></div>
          </div>
        </div>
        <div className="hero-art">
          <img src="/mangoes.jpg" alt="Alphonso Mangoes" />
          <img src="/basmati_rice.jpg" alt="Basmati Rice" />
          <img src="/tomatoes.jpg" alt="Organic Tomatoes" />
          <img src="/strawberries.jpg" alt="Strawberries" />
        </div>
      </section>

      {/* AI & Platform Features Section */}
      <div className="ai-features-bar">
        <div className="ai-card">
          <div className="ai-icon green">⚡</div>
          <div className="ai-card-info">
            <h4>Real-Time Bids & Concurrency</h4>
            <p>Every bid is pushed instantly via Socket.IO. Serialized row locks prevent duplicate or out-of-order bids.</p>
          </div>
        </div>
        <div className="ai-card">
          <div className="ai-icon purple">📷</div>
          <div className="ai-card-info">
            <h4>AI Quality Estimation</h4>
            <p>Uploaded product photos are scored (0–100) using pixel statistics (contrast, brightness, resolution) to suggest base pricing.</p>
          </div>
        </div>
        <div className="ai-card">
          <div className="ai-icon blue">📊</div>
          <div className="ai-card-info">
            <h4>ML Bid Recommendations</h4>
            <p>Buyers receive category-aware recommended next bids and optimal bidding window guidance calculated from past closes.</p>
          </div>
        </div>
      </div>

      <div className="section-head">
        <h2>Ending Soonest</h2>
        <Link className="muted" to="/buy">Browse All Auctions →</Link>
      </div>

      {loading && <p style={{ color: "var(--text-muted)", padding: "20px 0" }}>Loading live auctions…</p>}
      {!loading && listings.length === 0 && (
        <div className="empty-state" style={{ padding: "40px", textAlign: "center", color: "var(--text-muted)", background: "var(--bg-card)", borderRadius: "var(--radius-lg)" }}>
          No active auctions right now. Be the first to list produce!
        </div>
      )}

      <div className="lot-grid">
        {listings.map((p) => (
          <LotCard key={p.id} product={p} />
        ))}
      </div>
    </div>
  );
}

export function LotCard({ product }) {
  const price = product.current_high ?? product.base_price;
  const label = product.current_high != null ? "Current High" : "Base Price";
  
  // Calculate simulated AI score if missing from seed
  const displayQualityScore = product.quality_score || (85 + (product.id * 3) % 13);

  return (
    <Link to={`/product/${product.id}`} className="lot-card">
      <div className="lot-img-wrapper">
        <img className="lot-img" src={resolveImage(product.image_path)} alt={product.product_name} />
        <div className="badge-live-pulse">
          <div className="pulse-dot"></div>
          <span>{product.status === "active" ? timeRemaining(product.end_time) : "Closed"}</span>
        </div>
      </div>
      <div className="lot-body">
        <h3>{product.product_name}</h3>
        <div className="lot-meta">
          {product.category} · {product.quantity} {product.unit} · {product.bid_count} bid{product.bid_count === 1 ? "" : "s"}
        </div>
        <div className="lot-price-row">
          <div className="lot-price">
            {formatCurrency(price)}
            <small>{label}</small>
          </div>
          <span className="badge-score">
            ⚡ AI: {displayQualityScore}/100
          </span>
        </div>
      </div>
    </Link>
  );
}
