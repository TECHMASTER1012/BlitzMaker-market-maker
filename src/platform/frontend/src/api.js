import axios from "axios";
import { io } from "socket.io-client";

export const API_URL = process.env.REACT_APP_API_URL || "http://localhost:5000";

export const api = axios.create({ baseURL: `${API_URL}/api` });

// Attach the JWT (if present) to every request automatically.
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("bidblitz_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// A single shared socket instance for the whole app (created lazily so it
// isn't opened before the app mounts).
let socket = null;
export function getSocket() {
  if (!socket) {
    socket = io(API_URL, { autoConnect: true, transports: ["websocket", "polling"] });
  }
  return socket;
}

// Resolve an image path returned by the API (either "/uploads/xyz.jpg" from
// the backend, or a static "/apples.jpg" seed image served by the frontend
// itself) into a full URL the <img> tag can load.
export function resolveImage(imagePath) {
  if (!imagePath) return "/bidblitz.png";
  if (imagePath.startsWith("http://") || imagePath.startsWith("https://")) {
    return imagePath;
  }
  if (imagePath.startsWith("/uploads/") || imagePath.startsWith("uploads/")) {
    const clean = imagePath.startsWith("/") ? imagePath : `/${imagePath}`;
    return `${API_URL}${clean}`;
  }
  return imagePath.startsWith("/") ? imagePath : `/${imagePath}`;
}

export function formatCurrency(amount) {
  if (amount == null) return "-";
  return `₹${Number(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function timeRemaining(endTime) {
  const end = new Date(endTime.replace(" ", "T")).getTime();
  const diff = end - Date.now();
  if (diff <= 0) return "Ended";
  const h = Math.floor(diff / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  const s = Math.floor((diff % 60_000) / 1000);
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${s}s left`;
  return `${s}s left`;
}
