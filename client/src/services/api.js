import axios from "axios";
import toast from "react-hot-toast";

export const TOKEN_KEY = "rokto_token";

// Where the backend lives. Empty in development (Vite proxies /api to localhost:5000);
// in production set VITE_API_URL to the API's address, e.g. https://api.roktolagbebd.com
export const API_ORIGIN = (import.meta.env.VITE_API_URL || "").trim().replace(/\/+$/, "");

export const api = axios.create({
  baseURL: `${API_ORIGIN}/api`,
  headers: { "Content-Type": "application/json" },
});

// If a single request is still waiting after a while (a slow connection, or the API restarting
// after a deploy), say so once instead of looking broken. Each request is timed on its own,
// so many quick requests in a row never trigger it.
const SLOW_TOAST_MS = 8000;
const slow = new Set(); // requests that passed the limit and are still waiting
const isBangla = () => document.documentElement.lang === "bn";
const startWait = (config) => {
  const key = {};
  config.slowKey = key;
  config.slowTimer = setTimeout(() => {
    slow.add(key);
    toast.loading(
      isBangla()
        ? "সার্ভার সাড়া দিতে একটু বেশি সময় নিচ্ছে… অনুগ্রহ করে অপেক্ষা করুন।"
        : "The server is taking a little longer than usual… please wait.",
      { id: "server-slow" }
    );
  }, SLOW_TOAST_MS);
};
const endWait = (config) => {
  if (!config) return;
  clearTimeout(config.slowTimer);
  slow.delete(config.slowKey);
  if (!slow.size) toast.dismiss("server-slow");
};

// Attach the JWT to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  startWait(config);
  return config;
});
api.interceptors.response.use(
  (res) => {
    endWait(res.config);
    return res;
  },
  (err) => {
    endWait(err.config);
    return Promise.reject(err);
  }
);

// If a logged-in user gets a 401 (expired/invalid token), tell the app to log out.
// Failed login/register/Google attempts also return 401/409, so we skip those.
api.interceptors.response.use(
  (res) => res,
  (error) => {
    const url = error.config?.url || "";
    const isAuthAttempt = ["/auth/login", "/auth/register", "/auth/google", "/auth/reset-password", "/auth/2fa/"].some((p) =>
      url.includes(p)
    );
    if (
      error.response?.status === 401 &&
      !isAuthAttempt &&
      localStorage.getItem(TOKEN_KEY)
    ) {
      window.dispatchEvent(new CustomEvent("auth:expired", { detail: { message: error.response?.data?.message } }));
    }
    return Promise.reject(error);
  }
);