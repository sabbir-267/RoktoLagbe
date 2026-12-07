// controllers/donationController.js
// A donor's own donation history. (Blood banks keep their own donor list and records instead:
// see bankDonorController.js. Bank staff can't record donations for app users.)
import DonorProfile from "../models/DonorProfile.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { historyFor } from "../services/donationHistory.js";

// GET /api/donors/me/donations   The logged-in donor's own history (all sources)
export const listMyDonations = asyncHandler(async (req, res) => {
  const profile = await DonorProfile.findOne({ user: req.user._id }).select("_id lastDonationDate");
  if (!profile) return res.json({ success: true, donations: [] });
  res.json({ success: true, donations: await historyFor(profile) });
});
