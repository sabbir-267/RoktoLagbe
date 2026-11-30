import { api } from "./api";

// Volunteer riders and free rides for donors (see docs/volunteer-riders.md)

export const VEHICLE_TYPES = ["motorbike", "car", "cng", "rickshaw", "bicycle"];
// These need a registration number and a driving licence
export const LICENSED_VEHICLES = ["motorbike", "car", "cng"];
// These carry one passenger only
export const ONE_SEAT_VEHICLES = ["motorbike", "bicycle"];
export const RIDER_STATUSES = ["pending", "approved", "rejected", "suspended"];

export const RIDE_OPEN = ["pending", "accepted", "picked_up"];
export const RIDE_ACTIVE = ["accepted", "picked_up"];
export const RIDE_PENDING_MS = 30 * 60 * 1000;

// Tailwind classes for a rider application status chip
export const RIDER_STATUS_CHIP = {
  pending: "bg-amber-50 text-amber-800",
  approved: "bg-green-50 text-green-700",
  rejected: "bg-red-50 text-brand-red",
  suspended: "bg-gray-100 text-gray-600",
};

// Tailwind classes for a ride status chip
export const RIDE_STATUS_CHIP = {
  pending: "bg-amber-50 text-amber-800",
  accepted: "bg-blue-50 text-brand-blue",
  picked_up: "bg-indigo-50 text-indigo-700",
  completed: "bg-green-50 text-green-700",
  declined: "bg-gray-100 text-gray-600",
  cancelled: "bg-gray-100 text-gray-600",
  expired: "bg-gray-100 text-gray-600",
};

// ---- Riders ----

// body: { vehicleType, vehicleNumber?, licenseNo?, district, area?, latitude?, longitude?, serviceRadiusKm?, seats? }
export const applyRider = (body) => api.post("/riders/apply", body).then((r) => r.data);

// → { rider: RiderOwn | null }
export const getMyRider = () => api.get("/riders/me").then((r) => r.data);

// Approved rider. patch: { area?, district?, latitude?, longitude?, clearLocation?, serviceRadiusKm?, seats?, vehicleNumber? }
export const updateMyRider = (patch) => api.patch("/riders/me", patch).then((r) => r.data);

// Approved rider. body: { isAvailable, availableUntil? }
export const setRiderAvailability = (body) => api.put("/riders/me/availability", body).then((r) => r.data);

// Donor who accepted the request. params: { requestId, lat?, lng? } → { riders: [RiderCard], hospital }
export const getAvailableRiders = (params) => api.get("/riders/available", { params }).then((r) => r.data);

// ---- Rides ----

// body: { requestId, riderId, pickup: { address, lat?, lng? }, pickupAt?, note? } → { ride }
export const requestRide = (body) => api.post("/rides", body).then((r) => r.data);

// → { rides: [RideView] }
export const getMyRides = (requestId) =>
  api.get("/rides/mine", { params: requestId ? { requestId } : {} }).then((r) => r.data);

// Approved rider → { incoming, active, history }
export const getRiderRides = () => api.get("/rides/rider").then((r) => r.data);

export const getRide = (id) => api.get(`/rides/${id}`).then((r) => r.data);

const rideAction = (id, action, body) => api.post(`/rides/${id}/${action}`, body || {}).then((r) => r.data);
export const acceptRide = (id) => rideAction(id, "accept");
export const declineRide = (id) => rideAction(id, "decline");
export const pickedUpRide = (id) => rideAction(id, "picked-up");
export const completeRide = (id) => rideAction(id, "complete");
export const cancelRide = (id, reason) => rideAction(id, "cancel", reason ? { reason } : {});

// ---- Admin ----

// params: { status?, q?, page? } → { riders, total, page, pages }
export const adminListRiders = (params) => api.get("/admin/riders", { params }).then((r) => r.data);

// body: { status: "approved" | "rejected" | "suspended", reviewNote? }
export const adminReviewRider = (id, body) => api.patch(`/admin/riders/${id}`, body).then((r) => r.data);
