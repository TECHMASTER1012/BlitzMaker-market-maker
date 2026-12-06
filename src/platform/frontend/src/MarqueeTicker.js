import React from "react";

export default function MarqueeTicker() {
  const tickerItems = [
    { label: "Alphonso Mangoes", price: "₹550/crate", change: "+4.2%", up: true },
    { label: "Basmati Rice (Aged)", price: "₹1,250/sack", change: "+1.8%", up: true },
    { label: "Organic Tomatoes", price: "₹300/crate", change: "-0.5%", up: false },
    { label: "Farm Strawberries", price: "₹450/basket", change: "+3.1%", up: true },
    { label: "California Almonds", price: "₹850/kg", change: "+0.9%", up: true },
    { label: "Green Peas (Fresh)", price: "₹240/crate", change: "-1.2%", up: false },
    { label: "Nashik Red Onions", price: "₹420/quintal", change: "+2.4%", up: true },
  ];

  return (
    <div className="top-ticker-bar">
      <div className="ticker-badge">
        <span className="ticker-dot"></span>
        <span>LIVE MANDI TICKER</span>
      </div>
      <div className="ticker-track">
        <div className="ticker-content">
          {tickerItems.concat(tickerItems).map((item, idx) => (
            <div key={idx} className="ticker-item">
              <span className="item-name">{item.label}:</span>
              <span className="item-price">{item.price}</span>
              <span className={`item-change ${item.up ? "up" : "down"}`}>
                {item.up ? "▲" : "▼"} {item.change}
              </span>
              <span className="item-divider">•</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
