// server/src/controllers/requestDonationController.js
//
// Two-sided donation confirmation. After a donor who said yes gives blood, BOTH the requester
// and the donor confirm it, in either order. Only when both have confirmed is it recorded:
//   - adds a "request" entry to the donor's donation history
//   - resets the donor's last donation date (so they become "not eligible" for the gap period)
//   - adds 1 to their total donations and notifies them
// If a blood bank already recorded the same donation (within 3 days), that record is linked
// instead, so nothing is counted twice.
// Either side can take back their own confirmation, undo a recorded donation within 48 hours,
// or cancel the donation (before it is recorded), which frees the donor.
//
// :donorId is a donor profile id (requester or admin acting for the requester) or "me" (the donor).

import BloodRequest from "../models/BloodRequest.js";
import Donation from "../models/Donation.js";
import DonorProfile from "../models/DonorProfile.js";
import Notification from "../models/Notification.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { nextEligibleDate } from "../utils/eligibility.js";
import { emitToUser } from "../services/socket.js";
import { findSameDonation, preserveOldDate } from "../services/donationHistory.js";

const UNDO_MS = 48 * 60 * 60 * 1000;
const CONFIRMABLE = ["open", "in_progress", "fulfilled", "expired"];
const fmtDate = (d) => new Date(d).toISOString().slice(0, 10);

const SIDES = { requester: "requesterConfirmedAt", donor: "donorConfirmedAt" };

// Returns { r, side: "requester" | "donor", entry, other } or throws.
// `other` is the user on the other side (to notify): the donor's user, or the requester.
const loadSide = async (req, { allowCancelled = false } = {}) => {
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");

  const self = req.params.donorId === "me";
  let profile;
  if (self) {
    profile = await DonorProfile.findOne({ user: req.user._id }).select("_id user");
  } else {
    const owner = String(r.requester) === String(req.user._id);
    if (!owner && req.user.role !== "admin") {
      throw new ApiError(403, "Only the person who posted this request or the donor can do this");
    }
    profile = await DonorProfile.findById(req.params.donorId).select("_id user");
  }

  const entry = profile && r.matchedDonors.find((m) => String(m.donor) === String(profile._id));
  const ok = entry && (entry.response === "accepted" || (allowCancelled && entry.response === "cancelled"));
  if (!ok) {
    throw new ApiError(self ? 403 : 404, self ? "You have not accepted this request" : "This donor did not accept this request");
  }
  const side = self ? "donor" : "requester";
  return { r, side, entry, profile, other: side === "donor" ? r.requester : profile.user };
};

// Tells both sides' open pages to refresh this donor's donation state
const pushUpdate = (r, profile) => {
  for (const id of [r.requester, profile.user]) {
    try {
      emitToUser(id, "donation:update", { requestId: r._id, donorId: profile._id });
    } catch {
      /* socket pushes are best effort */
    }
  }
};

const notifyUser = async (userId, r, title, message) => {
  try {
    const n = await Notification.create({ user: userId, type: "request_update", title, message, relatedRequest: r._id });
    emitToUser(userId, "notification:new", { type: "request_update", relatedRequest: r._id, notificationId: n._id });
  } catch (err) {
    console.error("Donation notification failed:", err.message);
  }
};

const notifyDonor = (profile, r, title, message) => notifyUser(profile.user, r, title, message);

// Records that donor `donorId` gave blood for request `r` (shared by the confirm button and by
// marking a request fulfilled): history entry, last donation date reset, +1 total, notification.
export const recordRequestDonation = async (r, donorId, donatedAt, actorId) => {
  const profile = await DonorProfile.findById(donorId).select("user lastDonationDate totalDonations");
  if (!profile) throw new ApiError(404, "This donor's profile no longer exists");

  // Reuse a record of the same donation (bank-recorded or self-reported) instead of adding another
  const same = await findSameDonation(profile._id, donatedAt);
  if (!same && profile.lastDonationDate) await preserveOldDate(profile._id, profile.lastDonationDate, donatedAt);
  let donation;
  let created = false;
  let counts = false; // does this confirmation add 1 to totalDonations?
  if (same && same.source === "bank") {
    if (same.request && String(same.request) !== String(r._id)) {
      throw new ApiError(409, "That donation is already linked to another request");
    }
    same.request = r._id;
    donation = await same.save();
  } else if (same && same.source === "request") {
    throw new ApiError(409, `This donor already has a confirmed donation on ${fmtDate(same.donatedAt)}`);
  } else if (same) {
    // self-reported: upgrade it to a confirmed donation
    counts = !same.countedInTotal;
    Object.assign(same, {
      source: "request",
      status: "verified",
      request: r._id,
      verifiedBy: actorId,
      donatedAt,
      countedInTotal: true,
      previousLastDonation: profile.lastDonationDate,
    });
    donation = await same.save();
  } else {
    counts = true;
    created = true;
    donation = await Donation.create({
      donor: profile._id,
      request: r._id,
      donatedAt,
      units: 1,
      source: "request",
      status: "verified",
      verifiedBy: actorId,
      previousLastDonation: profile.lastDonationDate,
      countedInTotal: true,
    });
  }

  // Claim the slot atomically so a double click can't confirm twice
  const claimed = await BloodRequest.updateOne(
    { _id: r._id, matchedDonors: { $elemMatch: { donor: profile._id, response: "accepted", donation: { $exists: false } } } },
    { $set: { "matchedDonors.$.donation": donation._id } }
  );
  if (!claimed.modifiedCount) {
    if (created) await Donation.deleteOne({ _id: donation._id });
    throw new ApiError(409, "This donation is already confirmed");
  }

  const update = { $max: { lastDonationDate: donatedAt } };
  if (counts) update.$inc = { totalDonations: 1 };
  const fresh = await DonorProfile.findByIdAndUpdate(profile._id, update, { new: true }).select("lastDonationDate totalDonations user");

  const next = nextEligibleDate(fresh.lastDonationDate);
  await notifyDonor(
    fresh,
    r,
    "Donation confirmed – thank you!",
    `Your ${r.bloodGroup} donation at ${r.hospital} on ${fmtDate(donatedAt)} was confirmed and added to your donation history and the leaderboard. ` +
      `You can donate again from ${fmtDate(next)}.`
  );

  return { donation, fresh, next };
};

// One side confirms donor `donorId` gave blood for request `r`. Records the donation once both
// sides have confirmed. Shared by the confirm button and by marking a request fulfilled.
// -> { recorded: boolean, already: boolean, donation?, fresh?, next? }
export const confirmSide = async (r, donorId, side, donatedAt, actorId) => {
  const field = SIDES[side];
  const entry = r.matchedDonors.find((m) => String(m.donor) === String(donorId));
  if (!entry || entry.response !== "accepted") throw new ApiError(404, "This donor did not accept this request");
  if (entry.donation) throw new ApiError(409, "This donation is already confirmed");

  // The first side to confirm sets the date; the second confirms that same donation
  const when = entry.donatedAt || donatedAt;
  const set = { [`matchedDonors.$.${field}`]: new Date() };
  if (!entry.donatedAt) set["matchedDonors.$.donatedAt"] = when;
  const marked = await BloodRequest.updateOne(
    {
      _id: r._id,
      matchedDonors: { $elemMatch: { donor: entry.donor, response: "accepted", donation: { $exists: false }, [field]: { $exists: false } } },
    },
    { $set: set }
  );
  const fresh = await BloodRequest.findById(r._id);
  const now = fresh.matchedDonors.find((m) => String(m.donor) === String(entry.donor));
  if (!marked.modifiedCount && !now?.[field]) throw new ApiError(409, "This request was just changed. Refresh and try again.");

  if (!now.requesterConfirmedAt || !now.donorConfirmedAt || now.donation) {
    return { recorded: !!now.donation, already: !marked.modifiedCount, donatedAt: now.donatedAt };
  }
  try {
    const done = await recordRequestDonation(fresh, entry.donor, now.donatedAt, actorId);
    return { recorded: true, already: false, donatedAt: now.donatedAt, ...done };
  } catch (err) {
    // The other side's confirmation arrived at the same moment and recorded it first
    if (err.statusCode === 409 && /already confirmed/.test(err.message)) return { recorded: true, already: true, donatedAt: now.donatedAt };
    throw err;
  }
};

const stateOf = (entry) => ({
  requesterConfirmed: !!entry?.requesterConfirmedAt,
  donorConfirmed: !!entry?.donorConfirmedAt,
  recorded: !!entry?.donation,
  donatedAt: entry?.donatedAt || null,
});

const reloadState = async (r, donorId) => {
  const fresh = await BloodRequest.findById(r._id).select("matchedDonors");
  return stateOf(fresh?.matchedDonors.find((m) => String(m.donor) === String(donorId)));
};

// POST /api/requests/:id/donations/:donorId   Body: { donatedAt? }  (defaults to now)
export const confirmDonation = asyncHandler(async (req, res) => {
  const { r, side, entry, profile, other } = await loadSide(req);
  if (!CONFIRMABLE.includes(r.status)) {
    throw new ApiError(409, "Donations can only be confirmed on open, in-progress, fulfilled or expired requests");
  }
  if (entry.donation) throw new ApiError(409, "This donation is already confirmed");
  if (entry[SIDES[side]]) {
    throw new ApiError(409, side === "donor" ? "You already confirmed. Waiting for the requester to confirm." : "You already confirmed. Waiting for the donor to confirm.");
  }

  const donatedAt = req.body.donatedAt ? new Date(req.body.donatedAt) : new Date();
  if (donatedAt > new Date()) throw new ApiError(400, "Donation date cannot be in the future");
  const earliest = new Date(new Date(r.createdAt).getTime() - 24 * 60 * 60 * 1000);
  if (donatedAt < earliest) throw new ApiError(400, "Donation date cannot be before the request was posted");

  const result = await confirmSide(r, entry.donor, side, donatedAt, req.user._id);

  if (result.recorded && !result.already && side === "donor") {
    await notifyUser(other, r, "Donation confirmed by both sides", `The donor confirmed their ${r.bloodGroup} donation at ${r.hospital}. It is now recorded. Thank you!`);
  } else if (!result.recorded) {
    const day = fmtDate(result.donatedAt);
    if (side === "requester") {
      await notifyUser(other, r, "Please confirm your donation", `The requester confirmed you donated ${r.bloodGroup} blood at ${r.hospital} on ${day}. Open the request and confirm it too, so it is added to your donation history.`);
    } else {
      await notifyUser(other, r, "A donor says they donated", `A donor says they gave ${r.bloodGroup} blood for your request at ${r.hospital} on ${day}. Open your request and confirm it, so their donation is recorded.`);
    }
  }
  pushUpdate(r, profile);

  res.status(result.recorded ? 201 : 200).json({
    success: true,
    state: await reloadState(r, entry.donor),
    donation: result.donation ? { id: result.donation._id, donatedAt: result.donation.donatedAt, source: result.donation.source } : undefined,
    donor: result.fresh
      ? { lastDonationDate: result.fresh.lastDonationDate, nextEligibleDate: result.next, totalDonations: result.fresh.totalDonations }
      : undefined,
  });
});

// Reverts a recorded donation: removes it from the donor's history and restores their dates/total
const revertRecorded = async (r, entry) => {
  const donation = await Donation.findById(entry.donation).select("+previousLastDonation");
  if (donation && donation.source === "request") {
    if (Date.now() - new Date(donation.updatedAt).getTime() > UNDO_MS) {
      throw new ApiError(409, "A confirmation can only be undone within 48 hours. Contact an admin.");
    }
  }

  const released = await BloodRequest.updateOne(
    { _id: r._id, matchedDonors: { $elemMatch: { donor: entry.donor, donation: entry.donation } } },
    {
      $unset: {
        "matchedDonors.$.donation": 1,
        "matchedDonors.$.requesterConfirmedAt": 1,
        "matchedDonors.$.donorConfirmedAt": 1,
        "matchedDonors.$.donatedAt": 1,
        "matchedDonors.$.review": 1, // a rating only stands for a donation that happened
      },
    }
  );
  if (!released.modifiedCount) throw new ApiError(409, "This request was just changed. Refresh and try again.");
  if (entry.review) await refreshDonorRating(entry.donor);

  if (donation?.source === "request") {
    const profile = await DonorProfile.findById(entry.donor).select("lastDonationDate");
    await Donation.deleteOne({ _id: donation._id });
    if (profile) {
      const update = { $inc: { totalDonations: -1 } };
      // Put the previous date back only if this donation is what set the current one
      if (profile.lastDonationDate && +profile.lastDonationDate === +donation.donatedAt) {
        if (donation.previousLastDonation) update.$set = { lastDonationDate: donation.previousLastDonation };
        else update.$unset = { lastDonationDate: 1 };
      }
      await DonorProfile.updateOne({ _id: profile._id, totalDonations: { $gt: 0 } }, { $inc: update.$inc });
      const rest = { ...update };
      delete rest.$inc;
      if (Object.keys(rest).length) await DonorProfile.updateOne({ _id: profile._id }, rest);
    }
  } else if (donation) {
    // A bank record stays (the bank witnessed it); only the link to this request is removed
    donation.request = undefined;
    await donation.save();
  }
};

// ---------- Rating the donor ----------

// Recomputes a donor's average from every rating they have received
export const refreshDonorRating = async (donorId) => {
  const [agg] = await BloodRequest.aggregate([
    { $match: { "matchedDonors.donor": donorId } },
    { $unwind: "$matchedDonors" },
    { $match: { "matchedDonors.donor": donorId, "matchedDonors.review.stars": { $gte: 1 } } },
    { $group: { _id: null, avg: { $avg: "$matchedDonors.review.stars" }, count: { $sum: 1 } } },
  ]);
  await DonorProfile.updateOne(
    { _id: donorId },
    { $set: { ratingAvg: agg ? Math.round(agg.avg * 10) / 10 : 0, ratingCount: agg?.count || 0 } }
  );
};

// PUT /api/requests/:id/donations/:donorId/rating   Body: { stars, comment? }
// Only the person who posted the request, and only when the donation was recorded (both sides
// confirmed) or the donor accepted and then cancelled it themself. Rating again changes it.
export const rateDonor = asyncHandler(async (req, res) => {
  if (req.params.donorId === "me") throw new ApiError(403, "Only the requester can rate the donor");
  const r = await BloodRequest.findById(req.params.id);
  if (!r) throw new ApiError(404, "Request not found");
  if (String(r.requester) !== String(req.user._id)) {
    throw new ApiError(403, "Only the person who posted this request can rate the donor");
  }
  const entry = r.matchedDonors.find((m) => String(m.donor) === req.params.donorId);
  if (!entry || !["accepted", "cancelled"].includes(entry.response)) {
    throw new ApiError(404, "This donor did not accept this request");
  }
  const donorCancelled = entry.response === "cancelled";
  if (donorCancelled && entry.cancelledBy !== "donor") {
    throw new ApiError(409, "You cancelled this donation yourself, so there is nothing to rate");
  }
  if (!donorCancelled && !entry.donation) {
    throw new ApiError(409, "You can rate the donor once the donation is confirmed by both of you");
  }
  const which = donorCancelled
    ? { donor: entry.donor, response: "cancelled", cancelledBy: "donor" }
    : { donor: entry.donor, donation: entry.donation };

  const now = new Date();
  const stars = Number(req.body.stars);
  const comment = (req.body.comment || "").trim() || undefined;
  const first = !entry.review;
  const review = { stars, comment, ratedAt: entry.review?.ratedAt || now, updatedAt: now };
  const done = await BloodRequest.updateOne(
    { _id: r._id, matchedDonors: { $elemMatch: which } },
    { $set: { "matchedDonors.$.review": review } }
  );
  if (!done.modifiedCount) throw new ApiError(409, "This request was just changed. Refresh and try again.");
  await refreshDonorRating(entry.donor);

  const profile = await DonorProfile.findById(entry.donor).select("_id user ratingAvg ratingCount");
  if (first && profile) {
    await notifyDonor(
      profile,
      r,
      `You got a ${stars}-star rating`,
      donorCancelled
        ? `The requester rated you ${stars} out of 5 after you cancelled the ${r.bloodGroup} donation at ${r.hospital}${comment ? `: "${comment}"` : "."}`
        : `The requester rated your ${r.bloodGroup} donation at ${r.hospital} ${stars} out of 5${comment ? `: "${comment}"` : "."} Thank you for donating!`
    );
  }
  if (profile) pushUpdate(r, profile);
  res.json({
    success: true,
    review: { stars, comment: comment || "", ratedAt: review.ratedAt },
    donorRating: profile ? { avg: profile.ratingAvg, count: profile.ratingCount } : null,
  });
});

// DELETE /api/requests/:id/donations/:donorId
// Takes back your own confirmation, or undoes a recorded donation (within 48 hours).
export const undoDonation = asyncHandler(async (req, res) => {
  const { r, side, entry, profile, other } = await loadSide(req);
  const field = SIDES[side];

  if (entry.donation) {
    await revertRecorded(r, entry);
    await notifyUser(
      other,
      r,
      "Donation confirmation undone",
      `The ${side === "donor" ? "donor" : "requester"} undid the confirmed ${r.bloodGroup} donation at ${r.hospital}. It was removed from the donation history. Both sides can confirm it again if it did happen.`
    );
  } else if (entry[field]) {
    const unset = { [`matchedDonors.$.${field}`]: 1 };
    const otherField = side === "donor" ? SIDES.requester : SIDES.donor;
    if (!entry[otherField]) unset["matchedDonors.$.donatedAt"] = 1; // nobody has confirmed any more
    const done = await BloodRequest.updateOne(
      { _id: r._id, matchedDonors: { $elemMatch: { donor: entry.donor, donation: { $exists: false }, [field]: { $exists: true } } } },
      { $unset: unset }
    );
    if (!done.modifiedCount) throw new ApiError(409, "This request was just changed. Refresh and try again.");
  } else {
    throw new ApiError(404, "You have not confirmed this donation");
  }

  pushUpdate(r, profile);
  res.json({ success: true, state: await reloadState(r, entry.donor) });
});

// POST /api/requests/:id/donations/:donorId/cancel   Body: { reason? }
// Either side calls off an accepted donation that has not been recorded. The donor is freed
// (they can be matched to other requests straight away); any booked ride and live trip end.
export const cancelDonation = asyncHandler(async (req, res) => {
  const { r, side, entry, profile, other } = await loadSide(req);
  if (entry.donation) {
    throw new ApiError(409, "This donation is already recorded. Undo the confirmation first if it didn't happen.");
  }

  const now = new Date();
  const reason = (req.body.reason || "").trim() || undefined;
  const set = {
    "matchedDonors.$.response": "cancelled",
    "matchedDonors.$.cancelledAt": now,
    "matchedDonors.$.cancelledBy": side,
  };
  if (reason) set["matchedDonors.$.cancelReason"] = reason;
  const unset = { "matchedDonors.$.requesterConfirmedAt": 1, "matchedDonors.$.donorConfirmedAt": 1, "matchedDonors.$.donatedAt": 1 };
  const rideCancelled = entry.ride?.status === "booked";
  if (rideCancelled) {
    Object.assign(set, {
      "matchedDonors.$.ride.status": "cancelled",
      "matchedDonors.$.ride.cancelledAt": now,
      "matchedDonors.$.ride.cancelledBy": side,
      "matchedDonors.$.ride.updatedAt": now,
    });
  }
  if (entry.trip?.status === "on_the_way") {
    Object.assign(set, { "matchedDonors.$.trip.status": "stopped", "matchedDonors.$.trip.endedAt": now, "matchedDonors.$.trip.updatedAt": now });
    Object.assign(unset, { "matchedDonors.$.trip.lat": 1, "matchedDonors.$.trip.lng": 1, "matchedDonors.$.trip.accuracy": 1 });
  }

  const done = await BloodRequest.updateOne(
    { _id: r._id, matchedDonors: { $elemMatch: { donor: entry.donor, response: "accepted", donation: { $exists: false } } } },
    { $set: set, $unset: unset }
  );
  if (!done.modifiedCount) throw new ApiError(409, "This request was just changed. Refresh and try again.");

  // No donor is coming any more: back to open, so it reads as still looking for donors
  await BloodRequest.updateOne(
    { _id: r._id, status: "in_progress", "matchedDonors.response": { $ne: "accepted" } },
    { $set: { status: "open" } }
  );

  const why = reason ? ` Reason: ${reason}` : "";
  if (side === "donor") {
    await notifyUser(other, r, "A donor cancelled", `A donor who said yes to your ${r.bloodGroup} request at ${r.hospital} can no longer donate.${why} You can notify more matching donors from your request page.`);
  } else {
    await notifyUser(other, r, "Donation cancelled by the requester", `The requester cancelled your ${r.bloodGroup} donation at ${r.hospital}. You don't need to go.${why} Thank you for offering to help.`);
  }

  pushUpdate(r, profile);
  if (rideCancelled) {
    for (const id of [r.requester, profile.user]) {
      try {
        emitToUser(id, "ride:update", { requestId: r._id, donorId: profile._id, ride: null });
      } catch {
        /* best effort */
      }
    }
  }
  res.json({ success: true, cancelled: true });
});
