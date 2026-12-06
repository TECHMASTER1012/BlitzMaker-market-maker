import React from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "./context/AuthContext";

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  function handleLogout() {
    logout();
    navigate("/");
  }

  const isActive = (path) => location.pathname === path;

  return (
    <header className="nav">
      <Link to="/" className="nav-brand">
        <img src="/bidblitz.png" alt="BidBlitz" onError={(e) => (e.target.style.display = "none")} />
        <div className="brand-text-group">
          <span className="brand-name">BidBlitz</span>
          <span className="brand-tagline">Agri Auction Floor</span>
        </div>
      </Link>
      <nav className="nav-links">
        <Link to="/buy" className={isActive("/buy") ? "active" : ""}>Browse Auctions</Link>
        <Link to="/exchange" className={location.pathname.startsWith("/exchange") ? "active" : ""}>Live Exchange</Link>
        {user && <Link to="/sell" className={isActive("/sell") ? "active" : ""}>List Harvest</Link>}
        {user && <Link to="/account" className={isActive("/account") ? "active" : ""}>My Dashboard</Link>}
        <Link to="/info" className={isActive("/info") ? "active" : ""}>About Us</Link>
      </nav>
      <div className="nav-auth">
        {user ? (
          <>
            <div className="nav-user">
              <span>👤 {user.name ? user.name.split(" ")[0] : user.username}</span>
              <span className="user-role-tag">{user.role || "Member"}</span>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={handleLogout}>Log out</button>
          </>
        ) : (
          <>
            <Link className="btn btn-ghost btn-sm" to="/login">Log in</Link>
            <Link className="btn btn-primary btn-sm" to="/register">Register Free</Link>
          </>
        )}
      </div>
    </header>
  );
}
