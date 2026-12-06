import React, { useEffect, useState } from "react";
import { api } from "./api";
import { LotCard } from "./Home";

const CATEGORIES = [
  { value: "", label: "All Categories" },
  { value: "fruit", label: "🍎 Fruit" },
  { value: "vegetable", label: "🥦 Vegetables" },
  { value: "grain", label: "🌾 Grain" },
  { value: "nut", label: "🥜 Nuts" },
  { value: "pulse", label: "🫘 Pulses" },
  { value: "other", label: "📦 Other" },
];

export default function Buy() {
  const [products, setProducts] = useState([]);
  const [status, setStatus] = useState("active");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    setError("");
    api
      .get("/products", { params: { status: status || "all", category: category || undefined } })
      .then((res) => setProducts(res.data.products))
      .catch(() => setError("Could not load listings. Is the backend running?"))
      .finally(() => setLoading(false));
  }, [status, category]);

  const filteredProducts = products.filter((p) =>
    (p.product_name || "").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="page">
      <div className="section-head">
        <div>
          <h2 style={{ fontSize: "2.2rem" }}>Live Produce Auction Floor</h2>
          <p style={{ color: "var(--text-muted)", margin: "4px 0 0" }}>
            Real-time agricultural bidding with automated row-locked validation & AI quality scoring.
          </p>
        </div>
      </div>

      <div style={{ background: "var(--bg-card)", padding: "20px 24px", borderRadius: "var(--radius-lg)", border: "1px solid var(--border-color)", marginBottom: "32px" }}>
        <div className="field-row">
          <div className="field">
            <label>Search Produce</label>
            <input
              type="text"
              placeholder="Filter by produce name (e.g. Mangoes, Rice)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label>Auction Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">Active Bidding Floor</option>
              <option value="closed">Closed Auctions</option>
              <option value="all">All Auctions</option>
            </select>
          </div>
          <div className="field">
            <label>Category Filter</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}
      {loading && <p style={{ color: "var(--text-muted)", textAlign: "center", padding: "40px" }}>Loading live auctions…</p>}
      {!loading && filteredProducts.length === 0 && (
        <div style={{ textAlign: "center", padding: "60px 20px", background: "var(--bg-card)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border-color)", color: "var(--text-muted)" }}>
          <h3>No auctions match your search criteria.</h3>
          <p>Try switching category or clearing the search filter.</p>
        </div>
      )}

      <div className="lot-grid">
        {filteredProducts.map((p) => (
          <LotCard key={p.id} product={p} />
        ))}
      </div>
    </div>
  );
}
