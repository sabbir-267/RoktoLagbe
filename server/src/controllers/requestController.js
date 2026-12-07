import { autoNotifyForRequest } from "../services/autoNotify.js";
import DonorProfile from "../models/DonorProfile.js";
import BloodRequest from "../models/BloodRequest.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizePhone } from "../utils/phone.js";
import { normalizeBloodGroup } from "../utils/bloodGroup.js";
import { urgencyFromNeededBy } from "../utils/urgency.js";
import { REQUEST_GRACE_MS } from "../services/requestService.js";
import { endTripsForRequest } from "./tripController.js";
import { confirmSide } from "./requestDonationController.js";
import Notification from "../models/Notification.js";
import { emitToUser } from "../services/socket.js";

const MAX_ACTIVE_PER_USER = 3;
const ACTIVE = ["open", "in_progress"];

const TRANSITIONS = {
  open: ["in_progress", "fulfilled", "cancelled"],
  in_progress: ["open", "fulfilled", "cancelled"],
  fulfilled: [],
  cancelled: [],
  expired: [],
};
const OWNER_ALLOWED = ["fulfilled", "cancelled"];

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactCI = (s) => new RegExp(`^${escapeRegex(s.trim())}$`, "i");
const str = (v) => (typeof v === "string" && v.trim() ? v : undefined); // ignores arrays/objects

const isPrivileged = (u) => !!u && ["admin", "bank_staff"].includes(u.role);
const isOwnerOf = (r, u) => !!u && String(r.requester) === String(u._id);

// Single place that decides what each viewer may see.
// rawText and the ai block are deliberately never included.
const toRequestDto = (r, viewer) => {
  const owner = isOwnerOf(r, viewer);
  return {
    id: r._id,
    bloodGroup: r.bloodGroup,
    component: r.component,
    unitsNeeded: r.unitsNeeded,
    fulfilledUnits: r.fulfilledUnits,
    hospital: r.hospital,
    district: r.district,
    coordinates: r.location?.coordinates?.length === 2 ? r.location.coordinates : undefined,
    neededBy: r.neededBy,
    urgency: r.urgency,
    status: r.status,
    createdAt: r.createdAt,
    notes: viewer ? r.notes : undefined,
    contactPhone: viewer ? r.contactPhone : undefined,
    patientName: owner || isPrivileged(viewer) ? r.patientName : undefined,
    // Helps donors understand the need; shown to signed-in users, like the notes
    disease: viewer ? r.disease : undefined,
    isMine: owner || undefined,
    // Only the requester sees how many donors were alerted automatically
    autoNotify:
      owner && r.autoNotify?.at
        ? { at: r.autoNotify.at, notified: r.autoNotify.notified || 0, widened: !!r.autoNotify.widened, emailed: r.autoNotify.emailed || 0 }
        : undefined,
  };
};

// A donor's own part in a request: their answer and, once they said yes, where the two-sided
// donation confirmation stands. Shown only to that donor.
const COMMITTED = ["accepted", "cancelled"];
const donorView = (entry) => {
  if (!entry) return {};
  const view = { myResponse: entry.response };
  if (COMMITTED.includes(entry.response)) {
    view.myDonation = {
      requesterConfirmed: !!entry.requesterConfirmedAt,
      donorConfirmed: !!entry.donorConfirmedAt,
      recorded: !!entry.donation,
      donatedAt: entry.donatedAt || null,
      cancelledBy: entry.cancelledBy || null,
      cancelReason: entry.cancelReason || null,
      // The requester's rating of this donation, shown to the donor
      review: entry.review?.stars ? { stars: entry.review.stars, comment: entry.review.comment || "" } : null,
    };
  }
  return view;
};
const entryOf = (r, donorId) => donorId && r.matchedDonors.find((m) => String(m.donor) === String(donorId));
const viewerDonorId = async (user) =>
  user ? (await DonorProfile.findOne({ user: user._id }).select("_id").lean())?._id : undefined;

// Request card DTO plus the viewer's donor part (so lists can label "You accepted")
const toListDto = (r, viewer, donorId) => ({
  ...toRequestDto(r, viewer),
  ...(isOwnerOf(r, viewer) ? {} : donorView(entryOf(r, donorId))),
});

const pageParams = (req, defLimit = 12) => ({
  page: Math.max(parseInt(req.query.page, 10) || 1, 1),
  limit: Math.min(Math.max(parseInt(req.query.limit, 10) || defLimit, 1), 50),
});

const readCoords = (body) => {
  const { latitude, longitude } = body;
  if ((latitude === undefined) !== (longitude === undefined)) {
    throw new ApiError(400, "Provide both latitude and longitude, or neither");
  }
  return latitude === undefined
    ? null
    : { type: "Point", coordinates: [Number(longitude), Number(latitude)] };
};

export const createRequest = asyncHandler(async (req, res) => {
  const active = await BloodRequest.countDocuments({ requester: req.user._id, status: { $in: ACTIVE } });
  if (active >= MAX_ACTIVE_PER_USER) {
    throw new ApiError(409, `You already have ${MAX_ACTIVE_PER_USER} active requests. Close one before creating another.`);
  }

  const b = req.body;
  const coords = readCoords(b);
  const doc = new BloodRequest({
    requester: req.user._id,
    patientName: b.patientName,
    disease: b.disease,
    bloodGroup: normalizeBloodGroup(b.bloodGroup),
    component: b.component || "whole_blood",
    unitsNeeded: Number(b.unitsNeeded),
    hospital: b.hospital,
    district: b.district,
    contactPhone: b.contactPhone ? normalizePhone(b.contactPhone) : req.user.phone,
    neededBy: new Date(b.neededBy),
    notes: b.notes || undefined,
    urgency: urgencyFromNeededBy(b.neededBy),
    // 6B: the original free-text message (kept for auditing) and whether the form was AI-assisted
    rawText: typeof b.rawText === "string" ? b.rawText.slice(0, 1000) : undefined,
    ai: { parsedFromText: b.parsedFromText === true || b.parsedFromText === "true" },
  });
  if (coords) doc.location = coords;
  await doc.save();

  // Alert matching donors right away. A problem here must never undo the request itself.
  let autoNotify = null;
  try {
    autoNotify = await autoNotifyForRequest(doc);
  } catch (err) {
    console.error("Automatic donor alert failed:", err.message);
  }

  res.status(201).json({ success: true, request: toRequestDto(doc, req.user), autoNotify });
});

export const listRequests = asyncHandler(async (req, res) => {
  const { page, limit } = pageParams(req);
  // Requests stay listed while in progress: more donors may still be needed
  const status = str(req.query.status) ? req.query.status : { $in: ACTIVE };

  const filter = { status, neededBy: { $gt: new Date(Date.now() - REQUEST_GRACE_MS) } };
  if (str(req.query.bloodGroup)) filter.bloodGroup = normalizeBloodGroup(req.query.bloodGroup);
  if (str(req.query.district)) filter.district = exactCI(req.query.district);
  if (str(req.query.component)) filter.component = req.query.component;
  if (str(req.query.urgency)) filter.urgency = req.query.urgency;

  const [rows, total] = await Promise.all([
    BloodRequest.find(filter).sort({ neededBy: 1 }).skip((page - 1) * limit).limit(limit),
    BloodRequest.countDocuments(filter),
  ]);
  const donorId = await viewerDonorId(req.user);

  res.json({
    success: true, page, limit, total,
    pages: Math.ceil(total / limit),
    requests: rows.map((r) => toListDto(r, req.user, donorId)),
  });
});

// "My requests": requests the user posted and requests they said yes to as a donor.
// ?role=requested | accepted narrows it to one kind.
export const listMine = asyncHandler(async (req, res) => {
  const { page, limit } = pageParams(req, 20);
  const role = str(req.query.role);
  const donorId = await viewerDonorId(req.user);
  const posted = { requester: req.user._id };
  const accepted = donorId && { matchedDonors: { $elemMatch: { donor: donorId, response: { $in: COMMITTED } } } };
  const parts = role === "requested" ? [posted] : role === "accepted" ? (accepted ? [accepted] : []) : [posted, accepted].filter(Boolean);
  if (!parts.length) return res.json({ success: true, page, limit, total: 0, pages: 0, requests: [] });

  const filter = parts.length === 1 ? { ...parts[0] } : { $or: parts };
  if (str(req.query.status)) filter.status = req.query.status;

  const [rows, total] = await Promise.all([
    BloodRequest.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    BloodRequest.countDocuments(filter),
  ]);

  res.json({
    success: true, page, limit, total,
    pages: Math.ceil(total / limit),
    requests: rows.map((r) => toListDto(r, req.user, donorId)),
  });
});

export const getRequest = asyncHandler(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");

  // A donor notified about this request (their own entry), if the viewer is one
  const entry = req.user && !isOwnerOf(r, req.user) ? entryOf(r, await viewerDonorId(req.user)) : undefined;
  // A donor who said yes can still open the request after it closes, to confirm their donation
  const committed = entry && COMMITTED.includes(entry.response);
  const visible = ACTIVE.includes(r.status) || isOwnerOf(r, req.user) || isPrivileged(req.user) || committed;
  if (!visible) throw new ApiError(404, "Request not found");

  // A notified donor also gets their own answer ("pending" | "accepted" | "declined" | "cancelled")
  // and, once they said yes, where the two-sided donation confirmation stands.
  // Both are absent for everyone else, so the page knows not to show the donor's buttons.
  const dto = { ...toRequestDto(r, req.user), ...donorView(entry) };

  res.json({ success: true, request: dto });
});

export const updateRequest = asyncHandler(async (req, res) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");
  if (!isOwnerOf(r, req.user) && req.user.role !== "admin") {
    throw new ApiError(403, "You can only change your own requests");
  }
  const b = req.body; // bloodGroup is deliberately not editable
  // Editable while open or in progress (a donor said yes); closed requests are final
  if (!ACTIVE.includes(r.status)) throw new ApiError(409, "Only open or in-progress requests can be edited");

  for (const k of ["patientName", "disease", "hospital", "district", "notes"]) {
    if (b[k] !== undefined) r[k] = b[k];
  }
  if (b.contactPhone) r.contactPhone = normalizePhone(b.contactPhone);
  if (b.unitsNeeded !== undefined) {
    const n = Number(b.unitsNeeded);
    if (n < r.fulfilledUnits) throw new ApiError(400, "Units needed cannot be below units already fulfilled");
    r.unitsNeeded = n;
  }
  if (b.neededBy) {
    r.neededBy = new Date(b.neededBy);
    r.urgency = urgencyFromNeededBy(r.neededBy);
  }
  // Hospital pin can be set or fixed later
  const coords = readCoords(b);
  if (coords) r.location = coords;

  // Donors who said yes need to know if where or when changed
  const changed = ["hospital", "district", "neededBy"].filter((k) => r.isModified(k));
  await r.save();
  if (changed.length) await notifyAcceptedOfEdit(r, changed);
  res.json({ success: true, request: toRequestDto(r, req.user) });
});

const notifyAcceptedOfEdit = async (r, changed) => {
  try {
    const ids = r.matchedDonors.filter((m) => m.response === "accepted" && !m.donation).map((m) => m.donor);
    if (!ids.length) return;
    const profiles = await DonorProfile.find({ _id: { $in: ids } }).select("user").lean();
    const when = r.neededBy.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    const what = changed.map((k) => (k === "neededBy" ? "time" : k)).join(" and ");
    for (const p of profiles) {
      const n = await Notification.create({
        user: p.user,
        type: "request_update",
        title: "A request you accepted was updated",
        message: `The requester changed the ${what} of the ${r.bloodGroup} request. Now: ${r.hospital}, ${r.district}, needed by ${when}.`,
        relatedRequest: r._id,
      });
      emitToUser(p.user, "notification:new", { type: "request_update", relatedRequest: r._id, notificationId: n._id });
      emitToUser(p.user, "donation:update", { requestId: r._id, donorId: p._id });
    }
  } catch (err) {
    console.error("Notifying donors of a request edit failed:", err.message);
  }
};

export const setStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");

  const owner = isOwnerOf(r, req.user);
  const privileged = isPrivileged(req.user);
  if (!owner && !privileged) throw new ApiError(403, "You can only change your own requests");
  if (!privileged && !OWNER_ALLOWED.includes(status)) {
    throw new ApiError(403, "You can only mark your own request as fulfilled or cancelled");
  }
  if (!TRANSITIONS[r.status].includes(status)) {
    throw new ApiError(409, `Cannot change a ${r.status} request to ${status}`);
  }

  const update = { status };
  if (status === "fulfilled") {
    const units = req.body.fulfilledUnits !== undefined ? Number(req.body.fulfilledUnits) : r.unitsNeeded;
    if (units < 1 || units > r.unitsNeeded) {
      throw new ApiError(400, `fulfilledUnits must be between 1 and ${r.unitsNeeded}`);
    }
    update.fulfilledUnits = units;
  }

  // The status filter makes this safe if two people change it at once
  const updated = await BloodRequest.findOneAndUpdate(
    { _id: r._id, status: r.status },
    { $set: update },
    { new: true }
  );
  if (!updated) throw new ApiError(409, "This request was just changed by someone else. Refresh and try again.");
  // A closed request ends any live trips and clears their coordinates
  if (!ACTIVE.includes(status)) await endTripsForRequest(updated._id);

  // Fulfilled = the donors who said yes gave blood. That counts as the requester's confirmation
  // for each of them; a donation is recorded once the donor confirms too (two-sided, see
  // requestDonationController.js). The requester can untick donors who didn't donate (donorIds);
  // without a list every accepted donor is confirmed.
  const donations = { recorded: 0, awaitingDonor: 0, failed: [] };
  if (status === "fulfilled" && (owner || req.user.role === "admin")) {
    const chosen = Array.isArray(req.body.donorIds) ? new Set(req.body.donorIds.map(String)) : null;
    const now = new Date();
    for (const m of updated.matchedDonors) {
      if (m.response !== "accepted" || m.donation || m.requesterConfirmedAt) continue;
      if (chosen && !chosen.has(String(m.donor))) continue;
      try {
        const result = await confirmSide(updated, m.donor, "requester", now, req.user._id);
        if (result.recorded) donations.recorded += 1;
        else {
          donations.awaitingDonor += 1;
          const profile = await DonorProfile.findById(m.donor).select("user");
          if (profile) {
            const n = await Notification.create({
              user: profile.user,
              type: "request_update",
              title: "Please confirm your donation",
              message: `The requester marked their ${updated.bloodGroup} request at ${updated.hospital} as fulfilled and confirmed you donated. Open the request and confirm it too, so it is added to your donation history.`,
              relatedRequest: updated._id,
            });
            emitToUser(profile.user, "notification:new", { type: "request_update", relatedRequest: updated._id, notificationId: n._id });
            emitToUser(profile.user, "donation:update", { requestId: updated._id, donorId: m.donor });
          }
        }
      } catch (err) {
        donations.failed.push({ donorId: m.donor, message: err.message });
      }
    }
  }

  res.json({ success: true, request: toRequestDto(updated, req.user), donations });
});