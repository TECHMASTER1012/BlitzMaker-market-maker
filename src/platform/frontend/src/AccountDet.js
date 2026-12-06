import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, formatCurrency } from "./api";
import { useAuth } from "./context/AuthContext";

export default function AccountDet() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user) return;
    api
      .get("/account/me")
      .then((res) => setData(res.data))
      .catch(() => setError("Could not load your account telemetry."));
  }, [user]);

  if (!user) {
    return (
      <div className="page" style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
        <div className="form-card" style={{ textAlign: "center" }}>
          <h2>User Dashboard</h2>
          <p style={{ color: "var(--text-muted)", marginBottom: "24px" }}>
            Log in to manage your active auction listings and bids.
          </p>
          <Link className="btn btn-primary" to="/login">Log in to Account →</Link>
        </div>
      </div>
    );
  }

  if (error) return <div className="page"><div className="form-error">{error}</div></div>;
  if (!data) return <div className="page"><p style={{ color: "var(--text-muted)" }}>Loading user dashboard…</p></div>;

  return (
    <div className="page">
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: "28px" }}>
        {/* User Profile Card */}
        <div>
          <div style={{ background: "var(--bg-card)", border: "1px solid var(--border-color)", borderRadius: "var(--radius-lg)", padding: "24px", backdropFilter: "blur(16px)" }}>
            <div style={{ width: 64, height: 64, borderRadius: "50%", background: "linear-gradient(135deg, var(--emerald), var(--blue))", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.6rem", fontWeight: 800, marginBottom: "16px" }}>
              {data.user.name ? data.user.name.charAt(0) : "U"}
            </div>
            <h3 style={{ fontSize: "1.4rem", marginBottom: "4px" }}>{data.user.name}</h3>
            <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", margin: "0 0 12px" }}>@{data.user.username}</p>
            
            <div style={{ fontSize: "0.85rem", color: "var(--text-secondary)", display: "flex", flexDirection: "column", gap: "8px", paddingTop: "12px", borderTop: "1px solid var(--border-color)" }}>
              <div>📧 {data.user.email}</div>
              {data.user.mobile && <div>📱 {data.user.mobile}</div>}
              {(data.user.city || data.user.state) && (
                <div>📍 {[data.user.city, data.user.state].filter(Boolean).join(", ")}</div>
              )}
            </div>

            <div style={{ marginTop: "20px" }}>
              <span className="user-role-tag" style={{ fontSize: "0.8rem", padding: "4px 12px" }}>
                Role: {data.user.role || "Member"}
              </span>
            </div>
          </div>
        </div>

        {/* Dashboard Main Content */}
        <div>
          {/* My Listings */}
          <div style={{ background: "var(--bg-card)", border: "1px solid var(--border-color)", borderRadius: "var(--radius-lg)", padding: "24px", marginBottom: "28px", backdropFilter: "blur(16px)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <h3 style={{ fontSize: "1.3rem", margin: 0 }}>My Listed Produce Auctions</h3>
              <Link to="/sell" className="btn btn-primary btn-sm">+ New Listing</Link>
            </div>

            {data.myListings.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", fontStyle: "italic" }}>
                You haven't created any auction listings yet. <Link to="/sell" style={{ color: "var(--emerald)" }}>List your harvest →</Link>
              </p>
            ) : (
              <table className="bids-history-table">
                <thead>
                  <tr>
                    <th>Produce Lot</th>
                    <th>Status</th>
                    <th>Opening Price</th>
                    <th>Current High</th>
                    <th>Total Bids</th>
                  </tr>
                </thead>
                <tbody>
                  {data.myListings.map((p) => (
                    <tr key={p.id}>
                      <td><Link to={`/product/${p.id}`} style={{ fontWeight: 600 }}>{p.product_name}</Link></td>
                      <td>
                        <span className={`badge ${p.status === "active" ? "badge-live-pulse" : "badge-closed"}`} style={{ position: "relative", top: 0, right: 0 }}>
                          {p.status}
                        </span>
                      </td>
                      <td>{formatCurrency(p.base_price)}</td>
                      <td style={{ color: "var(--emerald)", fontWeight: 700 }}>{formatCurrency(p.current_high || p.base_price)}</td>
                      <td>{p.bid_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* My Bids */}
          <div style={{ background: "var(--bg-card)", border: "1px solid var(--border-color)", borderRadius: "var(--radius-lg)", padding: "24px", backdropFilter: "blur(16px)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <h3 style={{ fontSize: "1.3rem", margin: 0 }}>My Bidding Activity</h3>
              <Link to="/buy" className="btn btn-ghost btn-sm">Explore Floor →</Link>
            </div>

            {data.myBids.length === 0 ? (
              <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", fontStyle: "italic" }}>
                You haven't participated in any auctions yet. <Link to="/buy" style={{ color: "var(--emerald)" }}>Browse live auctions →</Link>
              </p>
            ) : (
              <table className="bids-history-table">
                <thead>
                  <tr>
                    <th>Auction Lot</th>
                    <th>My Highest Bid</th>
                    <th>Current High</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.myBids.map((b) => (
                    <tr key={b.product_id}>
                      <td><Link to={`/product/${b.product_id}`} style={{ fontWeight: 600 }}>{b.product_name}</Link></td>
                      <td>{formatCurrency(b.my_highest_bid)}</td>
                      <td style={{ color: "var(--emerald)", fontWeight: 700 }}>{formatCurrency(b.current_high)}</td>
                      <td>
                        {b.status === "active" ? (
                          <span style={{ color: "#60a5fa", fontWeight: 700 }}>⚡ Active Bidder</span>
                        ) : b.i_won ? (
                          <span style={{ color: "var(--emerald)", fontWeight: 700 }}>🏆 Winner</span>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>Closed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
