const jwt = require("jsonwebtoken");

// Verifies "Authorization: Bearer <token>" and attaches { id, username, role }
// to req.user. Rejects with 401 if missing/invalid.
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ success: false, message: "Missing auth token" });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}

// Like requireAuth, but does not fail the request if there's no token -
// useful for routes that are readable by guests but personalize for logged-in users.
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      /* ignore invalid token for optional auth */
    }
  }
  next();
}

module.exports = { requireAuth, optionalAuth };
