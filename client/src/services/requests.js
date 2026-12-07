import { api } from "./api";

export const listRequests = (params) => api.get("/requests", { params }).then((r) => r.data);

export const listMyRequests = (params) => api.get("/requests/mine", { params }).then((r) => r.data);

export const getRequest = (id) => api.get(`/requests/${id}`).then((r) => r.data);

export const createRequest = (payload) => api.post("/requests", payload).then((r) => r.data);

// Returns a DRAFT only. Nothing is saved until the person submits the form.
export const parseRequestText = (text) =>
  api.post("/requests/parse", { text }).then((r) => r.data);

// donorIds: when fulfilling, the accepted donors who actually gave blood (their donations get recorded)
export const setRequestStatus = (id, status, fulfilledUnits, donorIds) =>
  api
    .patch(`/requests/${id}/status`, {
      status,
      ...(fulfilledUnits ? { fulfilledUnits } : {}),
      ...(Array.isArray(donorIds) ? { donorIds } : {}),
    })
    .then((r) => r.data);

// Donor matching
export const getMatches = (id, params) =>
  api.get(`/requests/${id}/matches`, { params }).then((r) => r.data);

export const notifyMatches = (id, body) =>
  api.post(`/requests/${id}/notify`, body).then((r) => r.data);

export const getResponses = (id) => api.get(`/requests/${id}/responses`).then((r) => r.data);

// The requester edits their open request; send only the fields that changed
export const updateRequest = (id, changes) => api.patch(`/requests/${id}`, changes).then((r) => r.data);

export const respondToRequest = (id, response) =>
  api.post(`/requests/${id}/respond`, { response }).then((r) => r.data);

// Two-sided donation confirmation. donorId is a donor profile id (requester) or "me" (the donor).
// The donation is recorded once both the requester and the donor have confirmed.
export const confirmDonation = (requestId, donorId, donatedAt) =>
  api.post(`/requests/${requestId}/donations/${donorId}`, donatedAt ? { donatedAt } : {}).then((r) => r.data);

// Takes back your own confirmation, or undoes a recorded donation (within 48 hours)
export const undoDonation = (requestId, donorId) =>
  api.delete(`/requests/${requestId}/donations/${donorId}`).then((r) => r.data);

// The requester rates the donor (1-5 stars, optional comment) once the donation is recorded.
// Rating again changes the earlier rating.
export const rateDonor = (requestId, donorId, stars, comment) =>
  api.put(`/requests/${requestId}/donations/${donorId}/rating`, { stars, ...(comment ? { comment } : {}) }).then((r) => r.data);

// Either side calls off an accepted donation that hasn't been recorded
export const cancelDonation = (requestId, donorId, reason) =>
  api.post(`/requests/${requestId}/donations/${donorId}/cancel`, reason ? { reason } : {}).then((r) => r.data);
