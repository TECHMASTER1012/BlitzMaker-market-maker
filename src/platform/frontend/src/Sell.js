import React, { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./context/AuthContext";

function toLocalInputValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function Sell() {
  const { user } = useAuth();

  const now = new Date();
  const inOneDay = new Date(now.getTime() + 24 * 3600 * 1000);

  const [form, setForm] = useState({
    product_name: "",
    category: "fruit",
    description: "",
    quantity: "",
    unit: "kg",
    base_price: "",
    start_time: toLocalInputValue(now),
    end_time: toLocalInputValue(inOneDay),
  });
  const [image, setImage] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  if (!user) {
    return (
      <div className="page" style={{ display: "flex", justifyContent: "center", alignItems: "center" }}>
        <div className="form-card" style={{ textAlign: "center" }}>
          <h2>List Produce for Live Auction</h2>
          <p style={{ color: "var(--text-muted)", marginBottom: "24px" }}>
            You need a registered seller or member account to list harvest lots.
          </p>
          <Link className="btn btn-primary" to="/login">Log in to Continue →</Link>
        </div>
      </div>
    );
  }

  function update(field) {
    return (e) => setForm({ ...form, [field]: e.target.value });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setResult(null);
    setLoading(true);
    try {
      const data = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        if ((key === "start_time" || key === "end_time") && value) {
          data.append(key, `${value.replace("T", " ")}:00`);
        } else {
          data.append(key, value);
        }
      });
      if (image) data.append("image", image);

      const res = await api.post("/products", data, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      if (res.data.success) {
        setResult(res.data);
      } else {
        setError(res.data.message || "Could not create listing");
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not create listing.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page">
      <div className="form-card wide">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
          <div>
            <h2 style={{ fontSize: "1.8rem", margin: 0 }}>List Harvest for Live Auction</h2>
            <p style={{ color: "var(--text-muted)", margin: "4px 0 0", fontSize: "0.9rem" }}>
              Set starting floor price, duration, and let buyers compete live with AI quality scoring.
            </p>
          </div>
          <span className="badge-score" style={{ padding: "6px 12px", fontSize: "0.85rem" }}>⚡ AI Scoring Enabled</span>
        </div>

        {error && <div className="form-error">{error}</div>}
        {result && (
          <div className="form-success" style={{ padding: "18px" }}>
            ✅ <strong>Auction Floor Created Successfully!</strong>
            {result.qualityEstimate && (
              <div style={{ marginTop: "8px" }}>
                Photo AI Quality Score: <strong>{result.qualityEstimate.score}/100</strong> — base price multiplier applied.
              </div>
            )}
            <div style={{ marginTop: "12px" }}>
              <Link to={`/product/${result.productId}`} className="btn btn-primary btn-sm">View Your Live Auction →</Link>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Produce Name</label>
            <input
              placeholder="e.g. Alphonso Mangoes (crate), Basmati Rice (sack), Organic Tomatoes"
              value={form.product_name}
              onChange={update("product_name")}
              required
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label>Category</label>
              <select value={form.category} onChange={update("category")}>
                <option value="fruit">🍎 Fruit</option>
                <option value="vegetable">🥦 Vegetable</option>
                <option value="grain">🌾 Grain</option>
                <option value="nut">🥜 Nuts</option>
                <option value="pulse">🫘 Pulses</option>
                <option value="other">📦 Other</option>
              </select>
            </div>
            <div className="field">
              <label>Starting Base Price (₹)</label>
              <input type="number" min="1" step="0.01" placeholder="₹ Opening bid floor" value={form.base_price} onChange={update("base_price")} required />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label>Quantity</label>
              <input type="number" min="0.01" step="0.01" placeholder="e.g. 10, 25, 100" value={form.quantity} onChange={update("quantity")} required />
            </div>
            <div className="field">
              <label>Unit of Measure</label>
              <select value={form.unit} onChange={update("unit")}>
                <option value="kg">Kilograms (kg)</option>
                <option value="quintal">Quintal (100 kg)</option>
                <option value="ton">Metric Ton</option>
                <option value="crate">Crate</option>
                <option value="sack">Sack</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label>Description & Produce Details</label>
            <textarea
              rows={3}
              placeholder="Detail farm origin, harvest date, variety, organic certifications..."
              value={form.description}
              onChange={update("description")}
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label>Auction Start Time</label>
              <input type="datetime-local" value={form.start_time} onChange={update("start_time")} required />
            </div>
            <div className="field">
              <label>Auction Closing Time</label>
              <input type="datetime-local" value={form.end_time} onChange={update("end_time")} required />
            </div>
          </div>

          <div className="field" style={{ background: "rgba(139, 92, 246, 0.08)", padding: "16px", borderRadius: "var(--radius-md)", border: "1px dashed rgba(139, 92, 246, 0.3)" }}>
            <label style={{ color: "#c084fc", fontWeight: 700 }}>📷 Product Photo (AI Quality Scoring)</label>
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setImage(e.target.files[0])} />
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "4px" }}>
              Upload a clear photo. Our AI vision algorithm analyzes image resolution, contrast, sharpness, and brightness to estimate quality (0-100) and suggest optimal base pricing.
            </span>
          </div>

          <button className="btn btn-primary" style={{ width: "100%", marginTop: "12px" }} disabled={loading}>
            {loading ? "Initializing Auction Floor…" : "Launch Live Auction 🚀"}
          </button>
        </form>
      </div>
    </div>
  );
}
