// controllers/riderController.js
// Volunteer riders: applying, the rider's own profile and availability, and the list of
// available riders an accepted donor can choose from (docs/volunteer-riders.md).
import BloodRequest from "../models/BloodRequest.js";
import DonorProfile from "../models/DonorProfile.js";
import RiderProfile, { LICENSED_VEHICLES } from "../models/RiderProfile.js";
import RideRequest, { ACTIVE_RIDE_STATUSES } from "../models/RideRequest.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { canonicalDistrict } from "../utils/districts.js";
import { distanceKm } from "../services/matchScoring.js";
import {
  ACTIVE_REQUEST, availableNowFilter, hospitalOf, pointOf, refreshAvailability, settleRides,
  toRiderCard, toRiderOwn,
} from "../services/rideService.js";

const str = (v) => (typeof v === "string" ? v.trim() : "");
const MAX_LIST = 20;
const MAX_UNTIL_MS = 24 * 60 * 60 * 1000;

const point = (lat, lng) => ({ type: "Point", coordinates: [Number(lng), Number(lat)] });
const hasCoords = (b) => b.latitude !== undefined && b.latitude !== null && b.longitude !== undefined && b.longitude !== null;

// Loads the caller's approved rider profile or throws 403
export const approvedRiderOf = async (userId) => {
  const profile = await RiderProfile.findOne({ user: userId });
  if (!profile || profile.status !== "approved") throw new ApiError(403, "Only approved volunteer riders can do this");
  return profile;
};

// POST /api/riders/apply
export const applyRider = asyncHandler(async (req, res) => {
  const b = req.body;
  const licensed = LICENSED_VEHICLES.includes(b.vehicleType);
  const fields = {
    vehicleType: b.vehicleType,
    vehicleNumber: str(b.vehicleNumber).toUpperCase(),
    licenseNo: str(b.licenseNo),
    district: canonicalDistrict(b.district),
    area: str(b.area),
    serviceRadiusKm: b.serviceRadiusKm !== undefined && b.serviceRadiusKm !== null ? Number(b.serviceRadiusKm) : 10,
    seats: b.vehicleType === "motorbike" ? 1 : b.seats !== undefined && b.seats !== null ? Number(b.seats) : 1,
  };
  if (licensed && !fields.vehicleNumber) throw new ApiError(400, "Vehicle number is required for this vehicle");
  if (licensed && !fields.licenseNo) throw new ApiError(400, "Driving licence number is required for this vehicle");

  const existing = await RiderProfile.findOne({ user: req.user._id });
  if (existing && existing.status !== "rejected") {
    throw new ApiError(409, "You have already applied to volunteer as a rider");
  }

  let profile;
  try {
    if (existing) {
      // A rejected applicant may re-apply: the same profile goes back to "pending"
      existing.set({
        ...fields,
        status: "pending",
        reviewNote: "",
        reviewedBy: undefined,
        reviewedAt: undefined,
        isAvailable: false,
        availableUntil: undefined,
        activeRide: null,
        location: hasCoords(b) ? point(b.latitude, b.longitude) : undefined,
      });
      profile = await existing.save();
    } else {
      profile = await RiderProfile.create({
        ...fields,
        user: req.user._id,
        ...(hasCoords(b) ? { location: point(b.latitude, b.longitude) } : {}),
      });
    }
  } catch (err) {
    if (err?.code === 11000) throw new ApiError(409, "You have already applied to volunteer as a rider");
    throw err;
  }
  res.status(201).json({ success: true, rider: toRiderOwn(profile) });
});

// GET /api/riders/me
export const myRiderProfile = asyncHandler(async (req, res) => {
  const profile = await RiderProfile.findOne({ user: req.user._id });
  if (profile) await refreshAvailability(profile);
  res.json({ success: true, rider: profile ? toRiderOwn(profile) : null });
});

// PATCH /api/riders/me   (approved rider)
export const updateMyRiderProfile = asyncHandler(async (req, res) => {
  const profile = await approvedRiderOf(req.user._id);
  const b = req.body;
  if (b.area !== undefined) profile.area = str(b.area);
  if (b.district !== undefined) profile.district = canonicalDistrict(b.district);
  if (b.serviceRadiusKm !== undefined) profile.serviceRadiusKm = Number(b.serviceRadiusKm);
  if (b.seats !== undefined) profile.seats = profile.vehicleType === "motorbike" ? 1 : Number(b.seats);
  if (b.vehicleNumber !== undefined) {
    const v = str(b.vehicleNumber).toUpperCase();
    if (!v && LICENSED_VEHICLES.includes(profile.vehicleType)) {
      throw new ApiError(400, "Vehicle number is required for this vehicle");
    }
    profile.vehicleNumber = v;
  }
  if (b.clearLocation === true) profile.location = undefined;
  else if (hasCoords(b)) profile.location = point(b.latitude, b.longitude);
  await profile.save();
  await refreshAvailability(profile);
  res.json({ success: true, rider: toRiderOwn(profile) });
});

// PUT /api/riders/me/availability   { isAvailable, availableUntil? }
export const setAvailability = asyncHandler(async (req, res) => {
  const profile = await approvedRiderOf(req.user._id);
  const { isAvailable, availableUntil } = req.body;
  if (isAvailable) {
    let until;
    if (availableUntil !== undefined && availableUntil !== null && availableUntil !== "") {
      until = new Date(availableUntil);
      const ms = until.getTime() - Date.now();
      if (!(ms > 0)) throw new ApiError(400, "“Available until” must be in the future");
      if (ms > MAX_UNTIL_MS + 60 * 1000) throw new ApiError(400, "“Available until” can be at most 24 hours from now");
    }
    profile.isAvailable = true;
    profile.availableUntil = until;
  } else {
    profile.isAvailable = false;
    profile.availableUntil = undefined;
  }
  await profile.save();
  res.json({ success: true, rider: toRiderOwn(profile) });
});

// GET /api/riders/available?requestId=&lat=&lng=   (a donor who accepted that request)
export const availableRiders = asyncHandler(async (req, res) => {
  const r = await BloodRequest.findById(req.query.requestId).select("status matchedDonors hospital district location");
  if (!r) throw new ApiError(404, "Request not found");
  const donor = await DonorProfile.findOne({ user: req.user._id }).select("_id district location");
  const entry = donor && r.matchedDonors.find((m) => String(m.donor) === String(donor._id));
  if (!entry || entry.response !== "accepted") {
    throw new ApiError(403, "Only a donor who accepted this request can look for a ride");
  }
  if (!ACTIVE_REQUEST.includes(r.status)) throw new ApiError(409, "This request is closed");

  // Where the donor is: the position they sent, else their saved area, else the hospital pin
  const hasPos = req.query.lat !== undefined && req.query.lng !== undefined;
  const origin = hasPos ? [Number(req.query.lng), Number(req.query.lat)] : pointOf(donor.location) || pointOf(r.location);
  const districts = [...new Set([r.district, donor.district].filter(Boolean))];

  // Riders with a ride in progress are busy (settle first so stale rides don't count)
  const now = new Date();
  const candidatesQuery = {
    ...availableNowFilter(now),
    user: { $ne: req.user._id },
  };
  const near = origin
    ? { location: { $geoWithin: { $centerSphere: [origin, 50 / 6378.1] } } }
    : null;
  candidatesQuery.$and = [{ $or: [{ district: { $in: districts } }, ...(near ? [near] : [])] }];

  let candidates = await RiderProfile.find(candidatesQuery).limit(500).populate("user", "name isActive");
  if (candidates.length) {
    await settleRides({ rider: { $in: candidates.map((c) => c.user?._id).filter(Boolean) } });
  }
  const busy = new Set(
    (await RideRequest.distinct("rider", {
      rider: { $in: candidates.map((c) => c.user?._id).filter(Boolean) },
      status: { $in: ACTIVE_RIDE_STATUSES },
    })).map(String)
  );

  const rows = [];
  for (const p of candidates) {
    if (!p.user || !p.user.isActive || busy.has(String(p.user._id))) continue;
    const base = pointOf(p.location);
    const km = origin && base ? distanceKm(origin, base) : null;
    if (km !== null) {
      if (km > p.serviceRadiusKm) continue;
    } else if (!districts.includes(p.district)) continue;
    rows.push({ p, km });
  }
  rows.sort(
    (a, b) =>
      (a.km === null) - (b.km === null) ||
      (a.km ?? 0) - (b.km ?? 0) ||
      (b.p.completedRides || 0) - (a.p.completedRides || 0)
  );

  res.json({
    success: true,
    riders: rows.slice(0, MAX_LIST).map(({ p, km }) => toRiderCard(p, p.user.name, km)),
    hospital: hospitalOf(r),
  });
});
