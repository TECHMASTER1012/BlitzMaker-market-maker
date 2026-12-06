import React from "react";
import { Link } from "react-router-dom";

export default function Info() {
  return (
    <div className="page">
      <div style={{ maxWidth: "920px", margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: "40px" }}>
          <h2 style={{ fontSize: "2.4rem", marginBottom: "12px" }}>About BidBlitz</h2>
          <p style={{ color: "var(--text-secondary)", fontSize: "1.15rem", lineHeight: 1.6 }}>
            Connecting produce growers directly with wholesale buyers across India's agricultural mandi network for open, real-time price discovery.
          </p>
        </div>

        {/* Mission & Value Prop Cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "24px", marginBottom: "40px" }}>
          <div className="ai-card" style={{ flexDirection: "column" }}>
            <div className="ai-icon green" style={{ marginBottom: "14px" }}>🌱</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "8px" }}>For Farmers & Sellers</h3>
            <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
              List fresh produce lots with opening base prices and custom auction closing times. Bypass middlemen commission and get true competitive market value from multiple verified wholesale buyers.
            </p>
          </div>

          <div className="ai-card" style={{ flexDirection: "column" }}>
            <div className="ai-icon blue" style={{ marginBottom: "14px" }}>🛒</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "8px" }}>For Wholesale Buyers</h3>
            <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
              Access direct farm lots with instant live push updates, verified quality scores, and transparent bidding history. Place sub-second bids on active lots across major regional mandis.
            </p>
          </div>

          <div className="ai-card" style={{ flexDirection: "column" }}>
            <div className="ai-icon purple" style={{ marginBottom: "14px" }}>⚖️</div>
            <h3 style={{ fontSize: "1.25rem", marginBottom: "8px" }}>Fair Price Discovery</h3>
            <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
              All bids are timestamped and broadcast live over Socket.IO. When the auction clock hits zero, our automated lifecycle engine instantly picks the highest bidder as the winner.
            </p>
          </div>
        </div>

        {/* How It Works Steps */}
        <div style={{ background: "var(--bg-card)", border: "1px solid var(--border-color)", borderRadius: "var(--radius-lg)", padding: "36px", marginBottom: "40px", backdropFilter: "blur(16px)" }}>
          <h3 style={{ fontSize: "1.5rem", marginBottom: "20px", color: "var(--emerald)" }}>How BidBlitz Live Auctions Work</h3>
          
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "20px" }}>
            <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "20px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ color: "var(--emerald)", fontWeight: 800, fontSize: "1.2rem", marginBottom: "6px" }}>01. List Harvest</div>
              <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>Sellers upload produce photos, quantity, opening price, and closing countdown.</p>
            </div>
            <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "20px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ color: "var(--blue)", fontWeight: 800, fontSize: "1.2rem", marginBottom: "6px" }}>02. Live Bidding</div>
              <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>Buyers compete with live bids. Every bid updates instantly without refreshing.</p>
            </div>
            <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "20px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ color: "var(--purple)", fontWeight: 800, fontSize: "1.2rem", marginBottom: "6px" }}>03. Auto-Winner</div>
              <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>The moment time runs out, the highest bidder is selected as winner automatically.</p>
            </div>
          </div>
        </div>

        {/* CTA Banner */}
        <div style={{ textAlign: "center", background: "linear-gradient(135deg, rgba(16, 185, 129, 0.15), rgba(59, 130, 246, 0.15))", border: "1px solid rgba(16, 185, 129, 0.3)", borderRadius: "var(--radius-lg)", padding: "36px" }}>
          <h3 style={{ fontSize: "1.6rem", marginBottom: "8px" }}>Ready to Participate in Live Produce Auctions?</h3>
          <p style={{ color: "var(--text-secondary)", marginBottom: "20px" }}>Join verified farmers and buyers on the active bidding floor today.</p>
          <div style={{ display: "flex", gap: "16px", justifyContent: "center" }}>
            <Link to="/buy" className="btn btn-primary">Browse Live Auctions →</Link>
            <Link to="/register" className="btn btn-secondary">Create Free Account</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
