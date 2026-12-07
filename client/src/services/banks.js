import { api } from "./api";

export const listBanks = (params) => api.get("/banks", { params }).then((r) => r.data);

export const getBank = (id) => api.get(`/banks/${id}`).then((r) => r.data);
// ---------- Blood bank portal ----------
export const getMyBank = () => api.get("/banks/mine").then((r) => r.data);

export const applyForBank = (payload) => api.post("/banks/apply", payload).then((r) => r.data);

export const updateBank = (id, payload) => api.patch(`/banks/${id}`, payload).then((r) => r.data);

// Admin only
export const createBank = (payload) => api.post("/banks", payload).then((r) => r.data);

export const listStaff = (id) => api.get(`/banks/${id}/staff`).then((r) => r.data);

// Admin only
export const assignStaff = (id, phone) => api.post(`/banks/${id}/staff`, { phone }).then((r) => r.data);

// Admin only
export const removeStaff = (id, userId) => api.delete(`/banks/${id}/staff/${userId}`).then((r) => r.data);

// ---------- The bank's own donor list (this bank's staff only) ----------
export const listBankDonors = (id, params) => api.get(`/banks/${id}/donors`, { params }).then((r) => r.data);

export const addBankDonor = (id, payload) => api.post(`/banks/${id}/donors`, payload).then((r) => r.data);

export const updateBankDonor = (id, donorId, payload) =>
  api.patch(`/banks/${id}/donors/${donorId}`, payload).then((r) => r.data);

export const removeBankDonor = (id, donorId) => api.delete(`/banks/${id}/donors/${donorId}`).then((r) => r.data);

// ---------- Donation records of those donors ----------
export const listBankDonorDonations = (id, params) =>
  api.get(`/banks/${id}/donor-donations`, { params }).then((r) => r.data);

// payload: { donor, donatedAt, place, addToStock }
export const recordBankDonorDonation = (id, payload) =>
  api.post(`/banks/${id}/donor-donations`, payload).then((r) => r.data);

// payload: { donatedAt, place }   Correct a past record
export const updateBankDonorDonation = (id, recordId, payload) =>
  api.patch(`/banks/${id}/donor-donations/${recordId}`, payload).then((r) => r.data);

export const removeBankDonorDonation = (id, recordId) =>
  api.delete(`/banks/${id}/donor-donations/${recordId}`).then((r) => r.data);

export const uploadBankDonationPhoto = (id, recordId, blob) =>
  api
    .put(`/banks/${id}/donor-donations/${recordId}/photo`, blob, { headers: { "Content-Type": blob.type } })
    .then((r) => r.data);

export const removeBankDonationPhoto = (id, recordId) =>
  api.delete(`/banks/${id}/donor-donations/${recordId}/photo`).then((r) => r.data);

// The picture needs the login token, so it is fetched as a Blob rather than used as a plain <img src>
export const fetchBankDonationPhoto = (id, recordId) =>
  api.get(`/banks/${id}/donor-donations/${recordId}/photo`, { responseType: "blob" }).then((r) => r.data);
