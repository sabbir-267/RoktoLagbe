import { api } from "./api";

// Finishing a login that needs two-step verification (server: controllers/twoFactorController.js)
// email: only for accounts that have no email yet; without it the code is sent again.
export const sendTwoFactorCode = (challenge, email) =>
  api.post("/auth/2fa/send", email ? { challenge, email } : { challenge }).then((r) => r.data);
export const verifyTwoFactor = (challenge, code) => api.post("/auth/2fa/verify", { challenge, code }).then((r) => r.data);
