import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./context/AuthContext";

const initial = { name: "", username: "", email: "", mobile: "", password: "", role: "both", city: "", state: "" };

export default function Register() {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  function update(field) {
    return (e) => setForm({ ...form, [field]: e.target.value });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.post("/auth/register", form);
      if (res.data.success) {
        login(res.data.token, res.data.user);
        navigate("/buy");
      } else {
        setError(res.data.message || "Registration failed");
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not register. Is the server running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page" style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
      <div className="form-card wide">
        <h2 style={{ fontSize: "1.8rem", textAlign: "center", marginBottom: "8px" }}>Join the BidBlitz Floor</h2>
        <p style={{ color: "var(--text-muted)", textAlign: "center", marginBottom: "24px", fontSize: "0.9rem" }}>
          Register as a farmer, wholesaler, or trader for live agricultural auctions.
        </p>

        {error && <div className="form-error">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field-row">
            <div className="field">
              <label>Full Name</label>
              <input placeholder="e.g. Ramesh Kumar" value={form.name} onChange={update("name")} required />
            </div>
            <div className="field">
              <label>Username</label>
              <input placeholder="Choose a unique handle" value={form.username} onChange={update("username")} required />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>Email Address</label>
              <input type="email" placeholder="ramesh@example.com" value={form.email} onChange={update("email")} required />
            </div>
            <div className="field">
              <label>Mobile Number</label>
              <input placeholder="+91 9876543210" value={form.mobile} onChange={update("mobile")} />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>Primary Platform Role</label>
              <select value={form.role} onChange={update("role")}>
                <option value="both">🤝 Both Buyer & Seller</option>
                <option value="buyer">🛒 Buyer / Trader</option>
                <option value="seller">👩‍🌾 Seller / Farmer</option>
              </select>
            </div>
            <div className="field">
              <label>Password (Min 6 chars)</label>
              <input type="password" placeholder="••••••••" value={form.password} onChange={update("password")} minLength={6} required />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>City / Mandi Location</label>
              <input placeholder="e.g. Nashik, Ludhiana" value={form.city} onChange={update("city")} />
            </div>
            <div className="field">
              <label>State</label>
              <input placeholder="e.g. Maharashtra, Punjab" value={form.state} onChange={update("state")} />
            </div>
          </div>

          <button className="btn btn-primary" style={{ width: "100%", marginTop: "12px" }} disabled={loading}>
            {loading ? "Creating Account…" : "Complete Registration & Enter Floor →"}
          </button>
        </form>

        <p style={{ color: "var(--text-muted)", textAlign: "center", marginTop: "24px", fontSize: "0.9rem" }}>
          Already have an account? <Link to="/login" style={{ color: "var(--emerald)", fontWeight: 600 }}>Log in</Link>
        </p>
      </div>
    </div>
  );
}
