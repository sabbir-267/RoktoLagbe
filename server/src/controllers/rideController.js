// controllers/rideController.js
// Ride requests between accepted donors and volunteer riders (docs/volunteer-riders.md).
import BloodRequest from "../models/BloodRequest.js";
import DonorProfile from "../models/DonorProfile.js";
import RiderProfile from "../models/RiderProfile.js";
import RideRequest, { OPEN_RIDE_STATUSES, ACTIVE_RIDE_STATUSES } from "../models/RideRequest.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  ACTIVE_REQUEST, POPULATE, RIDER_LINK, RIDE_PENDING_MS, closeRide, donorLink, firstName, isAvailableNow,
  loadRide, notifyRide, pushRide, releaseLock, settleRides, toRideView,
} from "../services/rideService.js";
import { approvedRiderOf } from "./riderController.js";

const str = (v) => (typeof v === "string" ? v.trim() : "");
const MAX_AHEAD_MS = 2 * 24 * 60 * 60 * 1000;
const PAST_SLACK_MS = 10 * 60 * 1000;
const NOT_PENDING = "This ride request is no longer waiting for an answer";

const isAdmin = (u) => u?.role === "admin";
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);

// ---------- Create ----------

// POST /api/rides   { requestId, riderId, pickup: { address, lat?, lng? }, pickupAt?, note? }
export const createRide = asyncHandler(async (req, res) => {
  const { requestId, riderId, pickup, pickupAt, note } = req.body;

  const r = await BloodRequest.findById(requestId).select("status matchedDonors hospital district");
  if (!r) throw new ApiError(404, "Request not found");
  const donor = await DonorProfile.findOne({ user: req.user._id }).select("_id bloodGroup");
  const entry = donor && r.matchedDonors.find((m) => String(m.donor) === String(donor._id));
  if (!entry || entry.response !== "accepted") {
    throw new ApiError(403, "Only a donor who accepted this request can ask for a ride");
  }
  if (!ACTIVE_REQUEST.includes(r.status)) throw new ApiError(409, "This request is closed");

  const profile = await RiderProfile.findById(riderId).populate("user", "name isActive");
  if (!profile || profile.status !== "approved" || !profile.user?.isActive) throw new ApiError(404, "Rider not found");
  if (same(profile.user, req.user)) throw new ApiError(400, "You cannot request a ride from yourself");
  if (!isAvailableNow(profile)) throw new ApiError(409, "This rider is not available right now. Choose another rider.");

  // One open ride request per blood request
  await settleRides({ donor: req.user._id, bloodRequest: r._id });
  if (await RideRequest.exists({ donor: req.user._id, bloodRequest: r._id, status: { $in: OPEN_RIDE_STATUSES } })) {
    throw new ApiError(409, "You already have an open ride request for this blood request");
  }
  // The rider must not be busy with another ride
  await settleRides({ rider: profile.user._id });
  if (await RideRequest.exists({ rider: profile.user._id, status: { $in: ACTIVE_RIDE_STATUSES } })) {
    throw new ApiError(409, "This rider is busy with another ride. Choose another rider.");
  }

  let when = new Date();
  if (pickupAt !== undefined && pickupAt !== null && pickupAt !== "") {
    when = new Date(pickupAt);
    const ms = when.getTime() - Date.now();
    if (ms < -PAST_SLACK_MS) throw new ApiError(400, "Pickup time cannot be in the past");
    if (ms > MAX_AHEAD_MS) throw new ApiError(400, "Pickup time can be at most 2 days ahead");
    if (ms < 0) when = new Date();
  }
  const hasPoint = pickup.lat !== undefined && pickup.lat !== null && pickup.lng !== undefined && pickup.lng !== null;

  let ride;
  try {
    ride = await RideRequest.create({
      donor: req.user._id,
      rider: profile.user._id,
      riderProfile: profile._id,
      bloodRequest: r._id,
      donorBloodGroup: donor.bloodGroup,
      pickup: {
        address: str(pickup.address),
        ...(hasPoint ? { lat: Number(pickup.lat), lng: Number(pickup.lng) } : {}),
      },
      pickupAt: when,
      note: str(note),
      openKey: `${req.user._id}:${r._id}`,
    });
  } catch (err) {
    if (err?.code === 11000) throw new ApiError(409, "You already have an open ride request for this blood request");
    throw err;
  }

  ride = await loadRide(ride._id);
  await notifyRide(profile.user._id, {
    title: "New ride request",
    message: `New ride request from ${firstName(req.user.name)} (${donor.bloodGroup}) to ${r.hospital}`,
    link: RIDER_LINK,
  });
  await pushRide(ride);
  res.status(201).json({ success: true, ride: toRideView(ride, "donor") });
});

// ---------- Lists ----------

// GET /api/rides/mine?requestId=
export const myRides = asyncHandler(async (req, res) => {
  const filter = { donor: req.user._id };
  if (req.query.requestId) filter.bloodRequest = req.query.requestId;
  await settleRides(filter);
  const rides = await RideRequest.find(filter).sort({ createdAt: -1 }).limit(50).populate(POPULATE);
  res.json({ success: true, rides: rides.map((x) => toRideView(x, "donor")) });
});

// GET /api/rides/rider   (approved rider)
export const riderRides = asyncHandler(async (req, res) => {
  await approvedRiderOf(req.user._id);
  await settleRides({ rider: req.user._id });
  const [incoming, active, history] = await Promise.all([
    RideRequest.find({ rider: req.user._id, status: "pending" }).sort({ createdAt: -1 }).limit(50).populate(POPULATE),
    RideRequest.find({ rider: req.user._id, status: { $in: ACTIVE_RIDE_STATUSES } }).sort({ acceptedAt: -1 }).populate(POPULATE),
    RideRequest.find({ rider: req.user._id, status: { $nin: OPEN_RIDE_STATUSES } }).sort({ updatedAt: -1 }).limit(50).populate(POPULATE),
  ]);
  const view = (x) => toRideView(x, "rider");
  res.json({ success: true, incoming: incoming.map(view), active: active.map(view), history: history.map(view) });
});

// ---------- One ride ----------

// Loads the ride (settled) and the caller's side, or 404 for anyone else
const loadFor = async (req, { allowAdmin = false } = {}) => {
  const raw = await RideRequest.findById(req.params.id).select("donor rider");
  const side = raw && (same(raw.rider, req.user) ? "rider" : same(raw.donor, req.user) ? "donor" : null);
  const viewer = side || (allowAdmin && raw && isAdmin(req.user) ? "admin" : null);
  if (!viewer) throw new ApiError(404, "Ride not found");
  await settleRides({ _id: raw._id });
  const ride = await loadRide(raw._id);
  return { ride, viewer };
};

// GET /api/rides/:id   (the donor, the rider, admins)
export const getRide = asyncHandler(async (req, res) => {
  const { ride, viewer } = await loadFor(req, { allowAdmin: true });
  res.json({ success: true, ride: toRideView(ride, viewer) });
});

const riderOnly = async (req) => {
  const { ride, viewer } = await loadFor(req);
  if (viewer !== "rider") throw new ApiError(403, "Only the rider can do this");
  return ride;
};

const stillPendingFilter = (ride) => ({
  _id: ride._id,
  status: "pending",
  createdAt: { $gt: new Date(Date.now() - RIDE_PENDING_MS) },
});

// POST /api/rides/:id/accept
export const acceptRide = asyncHandler(async (req, res) => {
  const ride = await riderOnly(req);
  const profile = await approvedRiderOf(req.user._id);
  if (ride.status !== "pending") throw new ApiError(409, NOT_PENDING);

  // Take the per-rider lock: only one accept at a time can hold it
  const claim = () =>
    RiderProfile.findOneAndUpdate(
      { _id: profile._id, status: "approved", activeRide: null },
      { $set: { activeRide: ride._id } },
      { returnDocument: "after" }
    );
  let locked = await claim();
  if (!locked) {
    // A lock left by a ride that has already ended is stale: clear it and try once more
    const current = await RiderProfile.findById(profile._id).select("activeRide");
    const holder = current?.activeRide ? await RideRequest.findById(current.activeRide).select("status") : null;
    if (current?.activeRide && (!holder || !OPEN_RIDE_STATUSES.includes(holder.status))) {
      await RiderProfile.updateOne({ _id: profile._id, activeRide: current.activeRide }, { $set: { activeRide: null } });
      locked = await claim();
    }
  }
  if (!locked) throw new ApiError(409, "You already have an active ride. Finish it before accepting another.");
  // Belt and braces: no other accepted/picked-up ride may exist
  if (await RideRequest.exists({ rider: req.user._id, status: { $in: ACTIVE_RIDE_STATUSES }, _id: { $ne: ride._id } })) {
    await releaseLock(req.user._id, ride._id);
    throw new ApiError(409, "You already have an active ride. Finish it before accepting another.");
  }

  const now = new Date();
  const updated = await RideRequest.findOneAndUpdate(
    stillPendingFilter(ride),
    { $set: { status: "accepted", acceptedAt: now, respondedAt: now } },
    { returnDocument: "after" }
  ).populate(POPULATE);
  if (!updated) {
    await releaseLock(req.user._id, ride._id);
    await settleRides({ _id: ride._id });
    throw new ApiError(409, NOT_PENDING);
  }

  await notifyRide(updated.donor._id, {
    title: "Your ride request was accepted",
    message:
      `${updated.rider.name} accepted your ride request` +
      (updated.rider.phone ? `. You can call them on ${updated.rider.phone}.` : "."),
    link: donorLink(updated),
  });
  await pushRide(updated);
  res.json({ success: true, ride: toRideView(updated, "rider") });
});

// POST /api/rides/:id/decline
export const declineRide = asyncHandler(async (req, res) => {
  const ride = await riderOnly(req);
  if (ride.status !== "pending") throw new ApiError(409, NOT_PENDING);
  const updated = await closeRide(ride, "declined");
  if (!updated) throw new ApiError(409, NOT_PENDING);
  await notifyRide(updated.donor._id, {
    title: "Ride request declined",
    message: `Rider ${firstName(updated.rider.name).charAt(0).toUpperCase()}. declined your ride request, choose another rider.`,
    link: donorLink(updated),
  });
  res.json({ success: true, ride: toRideView(updated, "rider") });
});

// POST /api/rides/:id/picked-up
export const pickedUpRide = asyncHandler(async (req, res) => {
  const ride = await riderOnly(req);
  if (ride.status !== "accepted") throw new ApiError(409, "Only an accepted ride can be marked as picked up");
  const updated = await RideRequest.findOneAndUpdate(
    { _id: ride._id, status: "accepted" },
    { $set: { status: "picked_up", pickedUpAt: new Date() } },
    { returnDocument: "after" }
  ).populate(POPULATE);
  if (!updated) throw new ApiError(409, "This ride was just changed. Refresh and try again.");
  await pushRide(updated);
  res.json({ success: true, ride: toRideView(updated, "rider") });
});

// POST /api/rides/:id/complete
export const completeRide = asyncHandler(async (req, res) => {
  const ride = await riderOnly(req);
  if (!ACTIVE_RIDE_STATUSES.includes(ride.status)) throw new ApiError(409, "Only an accepted or picked-up ride can be completed");
  const updated = await closeRide(ride, "completed");
  if (!updated) throw new ApiError(409, "This ride was just changed. Refresh and try again.");
  await RiderProfile.updateOne({ _id: updated.riderProfile._id }, { $inc: { completedRides: 1 } });
  updated.riderProfile.completedRides = (updated.riderProfile.completedRides || 0) + 1;
  await notifyRide(updated.donor._id, {
    title: "Ride completed – thank you!",
    message: `Your ride with ${updated.rider.name} is complete. Thank you for donating blood!`,
    link: donorLink(updated),
  });
  await pushRide(updated);
  res.json({ success: true, ride: toRideView(updated, "rider") });
});

// POST /api/rides/:id/cancel   { reason? }   (the donor or the rider)
export const cancelRide = asyncHandler(async (req, res) => {
  const { ride, viewer } = await loadFor(req);
  if (!OPEN_RIDE_STATUSES.includes(ride.status)) throw new ApiError(409, "This ride is already over");
  const updated = await closeRide(ride, "cancelled", { cancelledBy: viewer, cancelReason: str(req.body?.reason) });
  if (!updated) throw new ApiError(409, "This ride was just changed. Refresh and try again.");

  const reason = updated.cancelReason ? ` Reason: ${updated.cancelReason}` : "";
  if (viewer === "donor") {
    await notifyRide(updated.rider._id, {
      title: "Ride request cancelled",
      message: `${firstName(updated.donor.name)} cancelled the ride request.${reason}`,
      link: RIDER_LINK,
    });
  } else {
    const wasAccepted = !!ride.acceptedAt;
    await notifyRide(updated.donor._id, {
      title: "Your ride was cancelled",
      message: `${wasAccepted ? updated.rider.name : "The rider"} cancelled the ride, choose another rider.${reason}`,
      link: donorLink(updated),
    });
  }
  res.json({ success: true, ride: toRideView(updated, viewer) });
});
