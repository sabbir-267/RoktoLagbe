// services/rideService.js
// Shared logic for volunteer riders and ride requests (docs/volunteer-riders.md):
// DTOs with the privacy rules, lazy expiry, closing rides, the per-rider "active ride" lock,
// notifications and live `ride:update` pushes.
import RiderProfile from "../models/RiderProfile.js";
import RideRequest, {
  OPEN_RIDE_STATUSES, ACTIVE_RIDE_STATUSES, RIDE_PENDING_MS,
} from "../models/RideRequest.js";
import Notification from "../models/Notification.js";
import { distanceKm } from "./matchScoring.js";
import { emitToUser } from "./socket.js";

export const ACTIVE_REQUEST = ["open", "in_progress"];
export const REQUEST_CLOSED_REASON = "The blood request was closed";
const CONTACT_STATUSES = ["accepted", "picked_up", "completed"];

// ---------- Small helpers ----------

export const pointOf = (loc) => {
  const c = loc?.coordinates;
  return Array.isArray(c) && c.length === 2 && c.every(Number.isFinite) ? [c[0], c[1]] : null;
};

export const roundKm = (km) => (km === null || km === undefined ? null : Math.round(km * 10) / 10);

export const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "Someone";
const initialOf = (name) => {
  const c = String(name || "").trim().charAt(0);
  return c ? `${c.toUpperCase()}.` : "";
};

const idOf = (v) => (v && v._id ? v._id : v);

// True while the rider's "Available now" switch is on and not past availableUntil
export const isAvailableNow = (p, now = Date.now()) =>
  !!p?.isAvailable && (!p.availableUntil || new Date(p.availableUntil).getTime() > now);

// Mongo filter for riders that are available right now
export const availableNowFilter = (now = new Date()) => ({
  status: "approved",
  isAvailable: true,
  $or: [{ availableUntil: null }, { availableUntil: { $gt: now } }],
});

// Turns the switch off when availableUntil has passed (lazily, when the profile is read)
export const refreshAvailability = async (profile) => {
  if (!profile?.isAvailable || isAvailableNow(profile)) return profile;
  await RiderProfile.updateOne(
    { _id: profile._id, isAvailable: true, availableUntil: profile.availableUntil },
    { $set: { isAvailable: false }, $unset: { availableUntil: 1 } }
  );
  profile.isAvailable = false;
  profile.availableUntil = undefined;
  return profile;
};

// ---------- DTOs ----------

// What the rider and admins see. `p.user` may be populated (admins get user details).
export const toRiderOwn = (p, { withUser = false } = {}) => {
  const point = pointOf(p.location);
  return {
    id: p._id,
    vehicleType: p.vehicleType,
    vehicleNumber: p.vehicleNumber || "",
    licenseNo: p.licenseNo || "",
    district: p.district,
    area: p.area || "",
    location: point ? { lat: point[1], lng: point[0] } : null,
    serviceRadiusKm: p.serviceRadiusKm,
    seats: p.seats,
    status: p.status,
    reviewNote: p.reviewNote || "",
    reviewedAt: p.reviewedAt || null,
    isAvailable: isAvailableNow(p),
    availableUntil: isAvailableNow(p) && p.availableUntil ? p.availableUntil : null,
    completedRides: p.completedRides || 0,
    hasActiveRide: !!p.activeRide,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    ...(withUser
      ? {
          user: p.user && p.user._id
            ? { id: p.user._id, name: p.user.name, phone: p.user.phone, email: p.user.email || null }
            : null,
        }
      : {}),
  };
};

// What a donor sees before acceptance: no name, phone, plate, licence, avatar or exact location.
// `name` is the rider's name (only its initial is used).
export const toRiderCard = (p, name, km = null) => ({
  riderId: p._id,
  vehicleType: p.vehicleType,
  seats: p.seats,
  area: p.area || "",
  district: p.district,
  distanceKm: roundKm(km),
  completedRides: p.completedRides || 0,
  firstNameInitial: initialOf(name),
});

const toRiderContact = (p, u) => ({
  riderId: p?._id ?? null,
  name: u?.name ?? null,
  phone: u?.phone ?? null,
  avatar: u?.avatar || null,
  vehicleType: p?.vehicleType ?? null,
  vehicleNumber: p?.vehicleNumber || "",
  completedRides: p?.completedRides || 0,
});

const hospitalOf = (r) => {
  const point = pointOf(r?.location);
  return {
    name: r?.hospital ?? null,
    district: r?.district ?? null,
    lat: point ? point[1] : null,
    lng: point ? point[0] : null,
  };
};
export { hospitalOf };

const pickupPoint = (ride) =>
  Number.isFinite(ride.pickup?.lat) && Number.isFinite(ride.pickup?.lng) ? [ride.pickup.lng, ride.pickup.lat] : null;

// The ride as seen by `viewer` ("donor" | "rider" | "admin"). The ride must be populated with POPULATE.
// Contacts follow the rules: rider details and the donor's phone only once the rider accepted.
export const toRideView = (ride, viewer = "donor") => {
  const showContacts = viewer === "admin" || CONTACT_STATUSES.includes(ride.status);
  const profile = ride.riderProfile && ride.riderProfile._id ? ride.riderProfile : null;
  const riderUser = ride.rider && ride.rider._id ? ride.rider : null;
  const donorUser = ride.donor && ride.donor._id ? ride.donor : null;
  const br = ride.bloodRequest && ride.bloodRequest._id ? ride.bloodRequest : null;
  const km = profile ? distanceKm(pointOf(profile.location), pickupPoint(ride)) : null;

  let rider;
  if (showContacts) rider = toRiderContact(profile, riderUser);
  else if (profile) rider = toRiderCard(profile, riderUser?.name, km);
  else rider = null;

  return {
    id: ride._id,
    status: ride.status,
    pickup: {
      address: ride.pickup?.address ?? "",
      lat: Number.isFinite(ride.pickup?.lat) ? ride.pickup.lat : null,
      lng: Number.isFinite(ride.pickup?.lng) ? ride.pickup.lng : null,
    },
    pickupAt: ride.pickupAt ?? null,
    note: ride.note || "",
    createdAt: ride.createdAt,
    acceptedAt: ride.acceptedAt ?? null,
    pickedUpAt: ride.pickedUpAt ?? null,
    completedAt: ride.completedAt ?? null,
    cancelledAt: ride.cancelledAt ?? null,
    cancelledBy: ride.cancelledBy ?? null,
    cancelReason: ride.cancelReason || "",
    expiresAt: ride.status === "pending" ? new Date(new Date(ride.createdAt).getTime() + RIDE_PENDING_MS) : null,
    hospital: hospitalOf(br),
    bloodRequestId: idOf(ride.bloodRequest),
    // Straight-line km from the rider's base to the pickup point (null when either is unknown)
    distanceKm: roundKm(km),
    rider,
    donor: {
      name: donorUser?.name ?? null,
      bloodGroup: ride.donorBloodGroup || null,
      ...(showContacts ? { phone: donorUser?.phone ?? null, avatar: donorUser?.avatar || null } : {}),
    },
  };
};

export const POPULATE = [
  { path: "donor", select: "name avatar phone" },
  { path: "rider", select: "name avatar phone" },
  { path: "riderProfile", select: "vehicleType vehicleNumber seats area district location completedRides" },
  { path: "bloodRequest", select: "hospital district location status bloodGroup" },
];

export const loadRide = (id) => RideRequest.findById(id).populate(POPULATE);

// ---------- Notifications and live updates (best effort) ----------

export const pushRide = async (rideOrId) => {
  try {
    const ride = rideOrId?.populated?.("donor") ? rideOrId : await loadRide(idOf(rideOrId));
    if (!ride) return;
    emitToUser(idOf(ride.donor), "ride:update", { ride: toRideView(ride, "donor") });
    emitToUser(idOf(ride.rider), "ride:update", { ride: toRideView(ride, "rider") });
  } catch (err) {
    console.error("Ride update push failed:", err.message);
  }
};

export const notifyRide = async (userId, { title, message, link }) => {
  if (!userId) return;
  try {
    const n = await Notification.create({ user: userId, type: "ride", title, message, link });
    try {
      emitToUser(userId, "notification:new", { type: "ride", link, notificationId: n._id });
    } catch {
      /* socket pushes are best effort */
    }
  } catch (err) {
    console.error("Ride notification failed:", err.message);
  }
};

export const donorLink = (ride) => `/requests/${idOf(ride.bloodRequest)}`;
export const RIDER_LINK = "/rider-portal";

// ---------- The one-active-ride lock ----------

export const releaseLock = (riderUserId, rideId) =>
  RiderProfile.updateOne({ user: riderUserId, activeRide: rideId }, { $set: { activeRide: null } }).catch((err) =>
    console.error("Releasing a rider's lock failed:", err.message)
  );

// ---------- Closing rides ----------

// Moves `ride` from its current status to `status` (atomic on the current status). Returns the
// updated ride, or null when someone else changed it first. Releases the rider's lock and pushes
// `ride:update` to both sides.
export const closeRide = async (ride, status, extra = {}) => {
  const now = new Date();
  const set = { status, ...extra };
  if (status === "cancelled") set.cancelledAt = now;
  if (status === "declined" || status === "expired") set.respondedAt = now;
  if (status === "completed") set.completedAt = now;
  const updated = await RideRequest.findOneAndUpdate(
    { _id: ride._id, status: ride.status },
    { $set: set, $unset: { openKey: 1 } },
    { returnDocument: "after" }
  ).populate(POPULATE);
  if (!updated) return null;
  await releaseLock(idOf(updated.rider), updated._id);
  await pushRide(updated);
  return updated;
};

// Lazily settles open rides matching `filter`: pending ones older than 30 minutes expire, and
// open ones whose blood request is closed (or gone) are cancelled. Returns how many changed.
export const settleRides = async (filter = {}) => {
  const rides = await RideRequest.find({ ...filter, status: { $in: OPEN_RIDE_STATUSES } }).populate({
    path: "bloodRequest",
    select: "status",
  });
  const cutoff = Date.now() - RIDE_PENDING_MS;
  let changed = 0;
  for (const ride of rides) {
    if (!ride.bloodRequest || !ACTIVE_REQUEST.includes(ride.bloodRequest.status)) {
      if (await closeRide(ride, "cancelled", { cancelledBy: null, cancelReason: REQUEST_CLOSED_REASON })) changed++;
    } else if (ride.status === "pending" && new Date(ride.createdAt).getTime() <= cutoff) {
      if (await closeRide(ride, "expired")) changed++;
    }
  }
  return changed;
};

// Called when a blood request is closed (fulfilled / cancelled / expired): cancels its open rides
// and tells the riders.
export const cancelRidesForRequest = async (requestId) => {
  try {
    const rides = await RideRequest.find({ bloodRequest: requestId, status: { $in: OPEN_RIDE_STATUSES } });
    for (const ride of rides) {
      const updated = await closeRide(ride, "cancelled", { cancelledBy: null, cancelReason: REQUEST_CLOSED_REASON });
      if (updated) {
        await notifyRide(idOf(updated.rider), {
          title: "Ride cancelled",
          message: `The ride for ${firstName(updated.donor?.name)} was cancelled because the blood request was closed.`,
          link: RIDER_LINK,
        });
      }
    }
  } catch (err) {
    console.error("Cancelling rides for a closed request failed:", err.message);
  }
};

// Cancels a rider's open rides (used when an admin suspends or rejects them)
export const cancelRidesForRider = async (riderUserId, reason) => {
  const rides = await RideRequest.find({ rider: riderUserId, status: { $in: OPEN_RIDE_STATUSES } });
  for (const ride of rides) {
    const updated = await closeRide(ride, "cancelled", { cancelledBy: null, cancelReason: reason });
    if (updated) {
      await notifyRide(idOf(updated.donor), {
        title: "Your ride was cancelled",
        message: `${reason}. Please choose another rider.`,
        link: donorLink(updated),
      });
    }
  }
};

export { OPEN_RIDE_STATUSES, ACTIVE_RIDE_STATUSES, RIDE_PENDING_MS };
