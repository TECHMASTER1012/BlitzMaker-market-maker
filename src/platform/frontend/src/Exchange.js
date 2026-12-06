import React, { useEffect, useState, useCallback } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { api, getSocket, formatCurrency } from "./api";
import { useAuth } from "./context/AuthContext";

/**
 * Live Exchange — continuous order book for standardised agri lots, with
 * the BlitzMaker market-making agent quoting both sides. Shows the book
 * (agent's quotes highlighted), price vs. the agent's fair-value estimate,
 * the agent's toxicity / risk telemetry, the trade tape, and an order ticket
 * so a logged-in BidBlitz user can trade against it.
 */
const SYMBOLS = ["WHEAT", "ONION", "MANGO"];

const MODE_COPY = {
  normal: { label: "Quoting normally", tone: "ok" },
  cooldown: { label: "Defensive: shock detected", tone: "warn" },
  unwind: { label: "Unwinding inventory", tone: "warn" },
  killed: { label: "Kill switch: reduce-only", tone: "bad" },
  no_reference: { label: "No two-sided market: quotes pulled", tone: "warn" },
  warming_up: { label: "Warming up", tone: "muted" },
};

function Gauge({ label, value, max = 1, fmt = (v) => v.toFixed(2), hint }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(1, Math.abs(value) / max)) * 100;
  const tone = pct > 66 ? "bad" : pct > 33 ? "warn" : "ok";
  return (
    <div className="mx-gauge" title={hint}>
      <div className="mx-gauge-head">
        <span>{label}</span>
        <b>{value == null ? "—" : fmt(value)}</b>
      </div>
      <div className="mx-gauge-track">
        <div className={`mx-gauge-fill ${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function InventoryBar({ inv, max }) {
  const half = Math.max(-1, Math.min(1, inv / max)) * 50;
  return (
    <div className="mx-inv">
      <div className="mx-inv-track">
        <div className="mx-inv-zero" />
        <div className={`mx-inv-fill ${inv >= 0 ? "long" : "short"}`} style={inv >= 0 ? { left: "50%", width: `${half}%` } : { left: `${50 + half}%`, width: `${-half}%` }} />
      </div>
      <div className="mx-inv-labels">
        <span>−{max}</span>
        <b>{inv > 0 ? `Long ${inv}` : inv < 0 ? `Short ${-inv}` : "Flat"} lots</b>
        <span>+{max}</span>
      </div>
    </div>
  );
}

function PriceChart({ history }) {
  const W = 640;
  const H = 220;
  const pad = 8;
  const pts = history.filter((h) => h.mid != null);
  if (pts.length < 2) return <div className="mx-chart-empty">Collecting ticks…</div>;
  const vals = pts.flatMap((h) => [h.mid, h.fair, h.trueValue].filter((v) => v != null));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(1, hi - lo);
  const x = (i) => pad + (i / (pts.length - 1)) * (W - 2 * pad);
  const y = (v) => H - pad - ((v - lo) / span) * (H - 2 * pad);
  const line = (key) =>
    pts
      .map((h, i) => (h[key] == null ? null : `${x(i).toFixed(1)},${y(h[key]).toFixed(1)}`))
      .filter(Boolean)
      .join(" ");
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-chart" role="img" aria-label="Mid price, agent fair value and simulated true value">
        <polyline points={line("trueValue")} className="mx-line truth" />
        <polyline points={line("mid")} className="mx-line mid" />
        <polyline points={line("fair")} className="mx-line fair" />
      </svg>
      <div className="mx-legend">
        <span><i className="mid" /> Market mid</span>
        <span><i className="fair" /> BlitzMaker fair value</span>
        <span><i className="truth" /> Hidden true value (demo only — the agent never sees it)</span>
        <span className="mx-range">{formatCurrency(lo)} – {formatCurrency(hi)}</span>
      </div>
    </div>
  );
}

function Book({ bids, asks }) {
  const maxQty = Math.max(1, ...bids.map((l) => l.qty), ...asks.map((l) => l.qty));
  const row = (l, side) => (
    <div key={`${side}-${l.price}`} className={`mx-book-row ${side} ${l.mmQty ? "mm" : ""}`}>
      <div className="mx-depth" style={{ width: `${(l.qty / maxQty) * 100}%` }} />
      <span className="px">{formatCurrency(l.price)}</span>
      <span className="qty">{l.qty}</span>
      <span className="tag">{l.mmQty ? `MM ${l.mmQty}` : ""}</span>
    </div>
  );
  const spread = bids.length && asks.length ? asks[0].price - bids[0].price : null;
  return (
    <div className="mx-book">
      <div className="mx-book-head"><span>Price (₹/qtl)</span><span>Lots</span><span /></div>
      {asks.slice(0, 8).reverse().map((l) => row(l, "ask"))}
      <div className="mx-spread">{spread != null ? `Spread ${formatCurrency(spread)}` : "One-sided book"}</div>
      {bids.slice(0, 8).map((l) => row(l, "bid"))}
    </div>
  );
}

export default function Exchange() {
  const params = useParams();
  const navigate = useNavigate();
  const symbol = SYMBOLS.includes((params.symbol || "").toUpperCase()) ? params.symbol.toUpperCase() : "ONION";
  const { user } = useAuth();
  const [snap, setSnap] = useState(null);
  const [me, setMe] = useState(null);
  const [ticket, setTicket] = useState({ side: "buy", price: "", qty: 5, tif: "GTC" });
  const [msg, setMsg] = useState(null);

  const loadMe = useCallback(() => {
    if (!user) return;
    api.get(`/market/${symbol}/me`).then((r) => setMe(r.data.me)).catch(() => {});
  }, [symbol, user]);

  useEffect(() => {
    setSnap(null);
    api.get(`/market/${symbol}`).then((r) => setSnap(r.data.snapshot)).catch(() => {});
    const socket = getSocket();
    socket.emit("joinMarket", symbol);
    const onTick = (s) => s.symbol === symbol && setSnap(s);
    socket.on("market:tick", onTick);
    return () => {
      socket.emit("leaveMarket", symbol);
      socket.off("market:tick", onTick);
    };
  }, [symbol]);

  useEffect(() => {
    loadMe();
    const t = setInterval(loadMe, 2000);
    return () => clearInterval(t);
  }, [loadMe]);

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    try {
      const price = ticket.price === "" ? (ticket.side === "buy" ? snap.asks[0]?.price : snap.bids[0]?.price) : Number(ticket.price);
      const r = await api.post(`/market/${symbol}/orders`, { ...ticket, price, qty: Number(ticket.qty) });
      const filled = r.data.fills.reduce((a, f) => a + f.qty, 0);
      const vsMM = r.data.fills.filter((f) => f.againstMarketMaker).reduce((a, f) => a + f.qty, 0);
      setMsg({ ok: true, text: filled ? `Filled ${filled} lots (${vsMM} against BlitzMaker)` : "Order resting in the book" });
      loadMe();
    } catch (err) {
      setMsg({ ok: false, text: err.response?.data?.message || "Order failed" });
    }
  }

  async function cancel(id) {
    await api.delete(`/market/${symbol}/orders/${id}`).catch(() => {});
    loadMe();
  }

  const a = snap?.agent;
  const mode = MODE_COPY[a?.mode] || MODE_COPY.warming_up;

  return (
    <div className="page mx-page">
      <div className="section-head mx-head">
        <div>
          <h2>Live Exchange</h2>
          <p className="mx-sub">
            Continuous trading in standard agri lots. <b>BlitzMaker</b>, our market-making agent, keeps a two-sided price while
            defending against informed traders, latency snipers and spoofers.
          </p>
        </div>
        <div className="mx-tabs" role="tablist">
          {SYMBOLS.map((s) => (
            <button key={s} role="tab" aria-selected={s === symbol} className={`mx-tab ${s === symbol ? "active" : ""}`} onClick={() => navigate(`/exchange/${s}`)}>
              {s}
            </button>
          ))}
        </div>
      </div>

      {!snap ? (
        <p style={{ color: "var(--text-muted)" }}>Connecting to the {symbol} book…</p>
      ) : (
        <div className="mx-grid">
          <section className="mx-card mx-span2">
            <div className="mx-card-head">
              <h4>{snap.label}</h4>
              <span className="mx-last">Last {formatCurrency(snap.lastPrice)}</span>
            </div>
            <PriceChart history={snap.history} />
          </section>

          <div className="mx-side-col">
          <section className="mx-card mx-agent">
            <div className="mx-card-head">
              <h4>BlitzMaker telemetry</h4>
              <span className={`mx-mode ${mode.tone}`}>{mode.label}</span>
            </div>
            <div className="mx-quote">
              <div><span>Bid</span><b className="bid">{a.bid ? `${formatCurrency(a.bid.price)} × ${a.bid.qty}` : "pulled"}</b></div>
              <div><span>Fair</span><b>{formatCurrency(a.fair)}</b></div>
              <div><span>Ask</span><b className="ask">{a.ask ? `${formatCurrency(a.ask.price)} × ${a.ask.qty}` : "pulled"}</b></div>
            </div>
            <InventoryBar inv={a.inventory} max={a.maxInventory} />
            <Gauge label="Toxicity (composite)" value={a.toxicity} hint="0.6 × VPIN excess + 0.4 × adverse markouts" />
            <Gauge label="VPIN" value={a.vpin} hint="Volume-synchronised probability of informed trading" />
            <Gauge label="Spoof score" value={a.spoofScore} hint="Large resting orders vanishing without trading" />
            <Gauge label="Flow imbalance" value={a.flowImbalance} fmt={(v) => (v > 0 ? "+" : "") + v.toFixed(2)} hint="Net taker buying (+) or selling (−)" />
            <div className="mx-kv">
              <span>Mark-to-market P&amp;L</span><b className={a.pnl >= 0 ? "pos" : "neg"}>{formatCurrency(a.pnl)}</b>
              <span>Volatility σ / tick</span><b>{a.sigma != null ? formatCurrency(a.sigma) : "—"}</b>
              <span>Markout bid / ask</span><b>{a.markoutBuy != null ? `${a.markoutBuy.toFixed(2)} / ${a.markoutSell.toFixed(2)}` : "—"}</b>
              <span>Shocks / sweeps seen</span><b>{a.stats.jumps} / {a.stats.sweeps}</b>
            </div>
          </section>
          <section className="mx-card">
            <div className="mx-card-head"><h4>Trade against the book</h4></div>
            {!user ? (
              <div className="mx-login">
                <p>Log in with your BidBlitz account to place orders.</p>
                <Link className="btn btn-primary btn-sm" to="/login">Log in</Link>
              </div>
            ) : (
              <form onSubmit={submit} className="mx-ticket">
                <div className="mx-side">
                  {["buy", "sell"].map((s) => (
                    <button type="button" key={s} className={`mx-side-btn ${s} ${ticket.side === s ? "active" : ""}`} onClick={() => setTicket({ ...ticket, side: s })}>
                      {s === "buy" ? "Buy" : "Sell"}
                    </button>
                  ))}
                </div>
                <label>
                  Price (₹/qtl, step {formatCurrency(snap.tickSize)})
                  <input type="number" step={snap.tickSize} min={snap.tickSize} placeholder="blank = best price" value={ticket.price} onChange={(e) => setTicket({ ...ticket, price: e.target.value })} />
                </label>
                <label>
                  Lots
                  <input type="number" min="1" max="50" step="1" value={ticket.qty} onChange={(e) => setTicket({ ...ticket, qty: e.target.value })} />
                </label>
                <label>
                  Time in force
                  <select value={ticket.tif} onChange={(e) => setTicket({ ...ticket, tif: e.target.value })}>
                    <option value="GTC">Good till cancelled</option>
                    <option value="IOC">Immediate or cancel</option>
                  </select>
                </label>
                <button className={`btn btn-primary mx-submit ${ticket.side}`}>{ticket.side === "buy" ? "Place buy order" : "Place sell order"}</button>
                {msg && <div className={msg.ok ? "mx-ok" : "form-error"}>{msg.text}</div>}
                {me && (
                  <div className="mx-me">
                    <div className="mx-kv">
                      <span>Your position</span><b>{me.inventory} lots</b>
                      <span>Your P&amp;L</span><b className={me.pnl >= 0 ? "pos" : "neg"}>{formatCurrency(me.pnl)}</b>
                    </div>
                    {me.openOrders.map((o) => (
                      <div key={o.id} className="mx-open">
                        <span className={o.side}>{o.side} {o.qty} @ {formatCurrency(o.price)}</span>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => cancel(o.id)}>Cancel</button>
                      </div>
                    ))}
                  </div>
                )}
              </form>
            )}
          </section>
          </div>

          <section className="mx-card">
            <div className="mx-card-head"><h4>Order book</h4><span className="mx-hint">MM = BlitzMaker's quote</span></div>
            <Book bids={snap.bids} asks={snap.asks} />
          </section>

          <section className="mx-card">
            <div className="mx-card-head"><h4>Trade tape</h4></div>
            <div className="mx-tape">
              {snap.tape.map((t, i) => (
                <div key={i} className={`mx-tape-row ${t.aggressor}`}>
                  <span>{t.aggressor === "buy" ? "▲" : "▼"} {formatCurrency(t.price)}</span>
                  <span>{t.qty}</span>
                  <span className="tag">{t.mm ? "MM" : ""}</span>
                </div>
              ))}
            </div>
          </section>

        </div>
      )}
    </div>
  );
}
