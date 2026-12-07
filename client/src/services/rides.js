import { api } from "./api";

// Book a Ride (docs/book-a-ride.md). donorId is a donor profile id (requester) or "me" (donor).

// -> { status, hospital: { name, district, lat?, lng? }, rides: [{ donorId, name, avatar, bloodGroup, phone?, ride }] }
export const getRides = (id) => api.get(`/requests/${id}/rides`).then((r) => r.data);

// body: { provider, driverName?, driverPhone?, vehicle?, pickupAddress?, pickupAt?, note? } -> { donorId, ride }
export const bookRide = (id, donorId, body) => api.put(`/requests/${id}/rides/${donorId}`, body).then((r) => r.data);

export const cancelRide = (id, donorId) => api.delete(`/requests/${id}/rides/${donorId}`).then((r) => r.data);
