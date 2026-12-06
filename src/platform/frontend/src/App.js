import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import MarqueeTicker from "./MarqueeTicker";
import Navbar from "./Navbar";
import Footer from "./Footer";
import Home from "./Home";
import Login from "./Login";
import Register from "./Register";
import AccountDet from "./AccountDet";
import Sell from "./Sell";
import Buy from "./Buy";
import Bid from "./Bid";
import Info from "./Info";
import Exchange from "./Exchange";
import "./App.css";

function App() {
  return (
    <AuthProvider>
      <Router>
        <div className="app-shell">
          <MarqueeTicker />
          <Navbar />
          <main className="main-content">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/home" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/account" element={<AccountDet />} />
              <Route path="/sell" element={<Sell />} />
              <Route path="/buy" element={<Buy />} />
              <Route path="/product/:id" element={<Bid />} />
              <Route path="/info" element={<Info />} />
              <Route path="/exchange" element={<Exchange />} />
              <Route path="/exchange/:symbol" element={<Exchange />} />
            </Routes>
          </main>
          <Footer />
        </div>
      </Router>
    </AuthProvider>
  );
}

export default App;
