import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./context/AuthContext";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e, customUser, customPass) {
    if (e) e.preventDefault();
    setError("");
    setLoading(true);
    const u = customUser || username;
    const p = customPass || password;

    try {
      const res = await api.post("/auth/login", { username: u, password: p });
      if (res.data.success) {
        login(res.data.token, res.data.user);
        navigate("/buy");
      } else {
        setError(res.data.message || "Login failed");
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not log in. Is the server running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page" style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
      <div className="form-card">
        <h2 style={{ fontSize: "1.8rem", textAlign: "center", marginBottom: "8px" }}>Welcome Back to BidBlitz</h2>
        <p style={{ color: "var(--text-muted)", textAlign: "center", marginBottom: "24px", fontSize: "0.9rem" }}>
          Log in to access live Socket.IO auction floors and bid intelligence.
        </p>

        {error && <div className="form-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button className="btn btn-primary" style={{ width: "100%", marginTop: "8px" }} disabled={loading}>
            {loading ? "Authenticating…" : "Sign In to Auction Floor →"}
          </button>
        </form>

        {/* One-Click Quick Demo Logins */}
        <div style={{ marginTop: "24px", paddingTop: "20px", borderTop: "1px solid var(--border-color)", textAlign: "center" }}>
          <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", display: "block", marginBottom: "12px" }}>
            ⚡ QUICK DEMO LOGINS:
          </span>
          <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => { setUsername("asha_seller"); setPassword("password123"); handleSubmit(null, "asha_seller", "password123"); }}
            >
              👩‍🌾 Asha (Seller)
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => { setUsername("ravi_buyer"); setPassword("password123"); handleSubmit(null, "ravi_buyer", "password123"); }}
            >
              👨‍💼 Ravi (Buyer)
            </button>
          </div>
        </div>

        <p style={{ color: "var(--text-muted)", textAlign: "center", marginTop: "20px", fontSize: "0.9rem" }}>
          New to BidBlitz? <Link to="/register" style={{ color: "var(--emerald)", fontWeight: 600 }}>Create an account</Link>
        </p>
      </div>
    </div>
  );
}
