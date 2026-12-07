// server/src/controllers/rideController.js
//
// "Book a Ride" (docs/book-a-ride.md). Rides themselves are booked in the Uber or Pathao
// app (neither offers a public booking API); this records the booking on our side so the
// other person knows a ride is coming and who the driver is.
//
// Rules:
//   - a ride can only be recorded for a donor whose response is "accepted", while the
//     request is open or in_progress
//   - the requester books for any accepted donor (/rides/:donorId); a donor books only
//     for themself (/rides/me)
//   - one live booking per donor: whoever booked it can change it; the requester cannot
//     replace a ride the donor booked, and the donor must cancel the requester's booking
//     before booking their own
//   - the requester cancels only rides they booked; the donor can cancel any ride for them
//   - only the requester, admins and that donor see a ride
import BloodRequest from "../models/BloodRequest.js";
import DonorProfile from "../models/DonorProfile.js";
import Notification from "../models/Notification.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { emitToUser } from "../services/socket.js";

const ACTIVE = ["open", "in_progress"];
export const RIDE_PROVIDERS = ["uber", "pathao", "other"];
const PROVIDER_NAME = { uber: "Uber", pathao: "Pathao", other: "a ride app" };
const DETAIL_FIELDS = ["driverName", "driverPhone", "vehicle", "pickupAddress", "note"];

const toRideDto = (ride) =>
  ride?.status
    ? {
        bookedBy: ride.bookedBy,
        provider: ride.provider,
        status: ride.status,
        driverName: ride.driverName || null,
        driverPhone: ride.driverPhone || null,
        vehicle: ride.vehicle || null,
        pickupAddress: ride.pickupAddress || null,
        pickupAt: ride.pickupAt ?? null,
        note: ride.note || null,
        bookedAt: ride.bookedAt ?? null,
        updatedAt: ride.updatedAt ?? null,
        cancelledAt: ride.cancelledAt ?? null,
        cancelledBy: ride.cancelledBy ?? null,
      }
    : null;

// ---------- Side effects (best effort) ----------

const notify = async (userId, r, title, message) => {
  try {
    const n = await Notification.create({ user: userId, type: "request_update", title, message, relatedRequest: r._id });
    emitToUser(userId, "notification:new", { type: "request_update", relatedRequest: r._id, notificationId: n._id });
  } catch (err) {
    console.error("Ride notification failed:", err.message);
  }
};

const push = (userIds, payload) => {
  for (const id of userIds) {
    try {
      emitToUser(id, "ride:update", payload);
    } catch {
      /* socket pushes are best effort */
    }
  }
};

// ---------- Who is acting, for which donor ----------

// Returns { r, actor: "requester" | "donor", entry, profile } or throws
const loadTarget = async (req) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");

  const self = req.params.donorId === "me";
  let profile;
  if (self) {
    profile = await DonorProfile.findOne({ user: req.user._id }).select("_id user bloodGroup");
  } else {
    if (String(r.requester) !== String(req.user._id)) {
      throw new ApiError(403, "Only the requester can book a ride for a donor");
    }
    profile = await DonorProfile.findById(req.params.donorId).select("_id user bloodGroup");
  }

  const entry = profile && r.matchedDonors.find((m) => String(m.donor) === String(profile._id));
  if (!entry || entry.response !== "accepted") {
    throw new ApiError(self ? 403 : 404, self ? "Only a donor who accepted this request can book a ride" : "This donor has not accepted your request");
  }
  if (!ACTIVE.includes(r.status)) throw new ApiError(409, "This request is closed");
  return { r, actor: self ? "donor" : "requester", entry, profile };
};

const entryFilter = (r, profile, extra = {}) => ({
  _id: r._id,
  status: { $in: ACTIVE },
  matchedDonors: { $elemMatch: { donor: profile._id, response: "accepted", ...extra } },
});

const describe = (ride) => {
  const bits = [ride.driverName, ride.vehicle].filter(Boolean).join(", ");
  return bits ? ` (${bits})` : "";
};

// ---------- Endpoints ----------

// PUT /api/requests/:id/rides/:donorId   (:donorId = a donor profile id, or "me")
// { provider, driverName?, driverPhone?, vehicle?, pickupAddress?, pickupAt?, note? }
export const bookRide = asyncHandler(async (req, res) => {
  const { r, actor, entry, profile } = await loadTarget(req);
  const prev = entry.ride;
  const live = prev?.status === "booked";

  if (live && prev.bookedBy !== actor) {
    throw new ApiError(
      409,
      actor === "requester"
        ? "This donor has already booked their own ride"
        : "The requester has already booked a ride for you. Cancel it first if you want to book your own."
    );
  }

  const now = new Date();
  const b = req.body;
  const ride = { bookedBy: actor, provider: b.provider, status: "booked", bookedAt: live ? prev.bookedAt : now, updatedAt: now };
  for (const f of DETAIL_FIELDS) {
    const v = typeof b[f] === "string" ? b[f].trim() : "";
    if (v) ride[f] = v;
  }
  if (b.pickupAt) ride.pickupAt = new Date(b.pickupAt);

  // Atomic: only if nobody else holds a live booking for this donor
  const free = { $or: [{ ride: { $exists: false } }, { ride: null }, { "ride.status": "cancelled" }, { "ride.bookedBy": actor }] };
  const updated = await BloodRequest.updateOne(entryFilter(r, profile, free), { $set: { "matchedDonors.$.ride": ride } });
  if (updated.modifiedCount !== 1) throw new ApiError(409, "This ride was just changed. Refresh and try again.");

  const dto = toRideDto(ride);
  const payload = { requestId: r._id, donorId: profile._id, ride: dto };
  push([r.requester, profile.user], payload);

  const app = PROVIDER_NAME[ride.provider];
  if (actor === "requester") {
    await notify(
      profile.user,
      r,
      live ? "Your ride was updated" : "A ride is booked for you",
      live
        ? `The requester changed the ${app} ride details${describe(ride)} for ${r.hospital}. Open the request to see them.`
        : `The requester booked a ${app} ride${describe(ride)} to take you to ${r.hospital}. Open the request to see the driver details.`
    );
  } else if (!live) {
    await notify(
      r.requester,
      r,
      `${req.user.name} booked a ride`,
      `A donor for your ${r.bloodGroup} request booked a ${app} ride to ${r.hospital}.`
    );
  }

  res.status(live ? 200 : 201).json({ success: true, donorId: profile._id, ride: dto });
});

// DELETE /api/requests/:id/rides/:donorId   (:donorId = a donor profile id, or "me")
export const cancelRide = asyncHandler(async (req, res) => {
  const { r, actor, entry, profile } = await loadTarget(req);
  const prev = entry.ride;
  if (prev?.status !== "booked") throw new ApiError(409, "There is no booked ride to cancel");
  if (actor === "requester" && prev.bookedBy !== "requester") {
    throw new ApiError(403, "Only the donor can cancel a ride they booked");
  }

  const now = new Date();
  const updated = await BloodRequest.updateOne(
    entryFilter(r, profile, { "ride.status": "booked", "ride.bookedBy": prev.bookedBy }),
    {
      $set: {
        "matchedDonors.$.ride.status": "cancelled",
        "matchedDonors.$.ride.cancelledAt": now,
        "matchedDonors.$.ride.cancelledBy": actor,
        "matchedDonors.$.ride.updatedAt": now,
      },
    }
  );
  if (updated.modifiedCount !== 1) throw new ApiError(409, "This ride was just changed. Refresh and try again.");

  const ride = { ...prev.toObject?.() ?? prev, status: "cancelled", cancelledAt: now, cancelledBy: actor, updatedAt: now };
  const dto = toRideDto(ride);
  push([r.requester, profile.user], { requestId: r._id, donorId: profile._id, ride: dto });

  const app = PROVIDER_NAME[prev.provider];
  if (actor === "requester") {
    await notify(profile.user, r, "Your ride was cancelled", `The requester cancelled the ${app} ride to ${r.hospital}.`);
  } else if (prev.bookedBy === "requester") {
    await notify(r.requester, r, `${req.user.name} cancelled the ride`, `The donor cancelled the ${app} ride you booked to ${r.hospital}. They may book their own or come another way.`);
  } else {
    await notify(r.requester, r, `${req.user.name} cancelled their ride`, `A donor for your ${r.bloodGroup} request cancelled their ${app} ride.`);
  }

  res.json({ success: true, donorId: profile._id, ride: dto });
});

// GET /api/requests/:id/rides
// Requester/admin: every accepted donor (with or without a ride). Donor: only their own.
export const getRides = asyncHandler(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");

  const owner = String(r.requester) === String(req.user._id);
  const admin = req.user.role === "admin";
  let entries;
  if (owner || admin) {
    entries = r.matchedDonors.filter((m) => m.response === "accepted");
  } else {
    const donor = await DonorProfile.findOne({ user: req.user._id }).select("_id");
    const mine = donor && r.matchedDonors.find((m) => String(m.donor) === String(donor._id));
    if (!mine || mine.response !== "accepted") throw new ApiError(403, "You cannot see rides for this request");
    entries = [mine];
  }

  const profiles = await DonorProfile.find({ _id: { $in: entries.map((m) => m.donor) } })
    .select("bloodGroup user")
    .populate("user", "name avatar phone")
    .lean();
  const byId = new Map(profiles.map((p) => [String(p._id), p]));

  const rides = [];
  for (const m of entries) {
    const p = byId.get(String(m.donor));
    if (!p) continue;
    rides.push({
      donorId: p._id,
      name: p.user?.name,
      avatar: p.user?.avatar,
      bloodGroup: p.bloodGroup,
      phone: owner || admin ? p.user?.phone : undefined, // already shared once the donor accepted
      ride: toRideDto(m.ride),
    });
  }

  const c = r.location?.coordinates;
  res.json({
    success: true,
    status: r.status,
    hospital: { name: r.hospital, district: r.district, ...(Array.isArray(c) && c.length === 2 ? { lat: c[1], lng: c[0] } : {}) },
    rides,
  });
});
