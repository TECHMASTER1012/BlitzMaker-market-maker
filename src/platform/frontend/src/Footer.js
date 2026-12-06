import React, { useState } from "react";
import { Link } from "react-router-dom";

export default function Footer() {
  const [email, setEmail] = useState("");
  const [subscribed, setSubscribed] = useState(false);

  function handleSubscribe(e) {
    e.preventDefault();
    if (email) {
      setSubscribed(true);
      setEmail("");
    }
  }

  return (
    <footer className="main-footer">
      <div className="footer-container">
        <div className="footer-grid">
          {/* Brand Info */}
          <div className="footer-col brand-col">
            <div className="footer-brand">
              <img src="/bidblitz.png" alt="BidBlitz" onError={(e) => (e.target.style.display = "none")} />
              <span className="footer-brand-title">BidBlitz</span>
            </div>
            <p className="footer-desc">
              India's transparent real-time agricultural auction floor. Connecting produce farmers directly with wholesale buyers for fair market price discovery.
            </p>
            <div className="trust-badges">
              <span className="trust-chip">🛡️ Verified Sellers</span>
              <span className="trust-chip">🔒 Serialized Bids</span>
              <span className="trust-chip">⚡ Instant Push</span>
            </div>
          </div>

          {/* Quick Links */}
          <div className="footer-col">
            <h4>Quick Links</h4>
            <ul>
              <li><Link to="/buy">Browse Live Floor</Link></li>
              <li><Link to="/sell">List Harvest Lot</Link></li>
              <li><Link to="/account">User Dashboard</Link></li>
              <li><Link to="/info">About BidBlitz</Link></li>
              <li><Link to="/login">Sign In</Link></li>
            </ul>
          </div>

          {/* Commodity Categories */}
          <div className="footer-col">
            <h4>Categories</h4>
            <ul>
              <li><Link to="/buy?category=fruit">Fresh Fruits (Mangoes, Apples)</Link></li>
              <li><Link to="/buy?category=vegetable">Farm Vegetables (Tomatoes, Peas)</Link></li>
              <li><Link to="/buy?category=grain">Grains & Rice (Basmati, Wheat)</Link></li>
              <li><Link to="/buy?category=pulse">Pulses & Beans (Chickpeas, Lentils)</Link></li>
              <li><Link to="/buy?category=nut">Nuts & Dry Fruits (Almonds, Walnuts)</Link></li>
            </ul>
          </div>

          {/* Mandi Locations & Newsletter */}
          <div className="footer-col">
            <h4>Mandi Locations & Updates</h4>
            <p className="mandi-list">
              📍 Connected Mandis: Nashik, Ludhiana, Pune, Nagpur, Azadpur Delhi, Bangalore.
            </p>
            
            <div className="newsletter-box">
              <span className="newsletter-title">Subscribe for Mandi Price Alerts</span>
              {subscribed ? (
                <div className="subscribed-msg">✅ Subscribed to daily price updates!</div>
              ) : (
                <form onSubmit={handleSubscribe} className="newsletter-form">
                  <input
                    type="email"
                    placeholder="Enter email address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                  <button type="submit" className="btn btn-primary btn-sm">Join</button>
                </form>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Copyright & Legal Links */}
        <div className="footer-bottom">
          <div>
            © {new Date().getFullYear()} BidBlitz Agricultural Auctions Inc. All rights reserved.
          </div>
          <div className="footer-legal-links">
            <a href="#privacy">Privacy Policy</a>
            <span>•</span>
            <a href="#terms">Terms of Trade</a>
            <span>•</span>
            <a href="#security">Buyer Protection</a>
            <span>•</span>
            <a href="#contact">Mandi Helpline: 1800-BID-BLITZ</a>
          </div>
        </div>
      </div>
    </footer>
  );
}
