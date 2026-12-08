// models/BankDonor.js
// A blood bank's own donor list. These are the bank's donors, not app accounts:
// only that bank's staff can see or change them (name, blood group, phone).
import mongoose from "mongoose";
import { BLOOD_GROUPS } from "../utils/bloodGroup.js";

const bankDonorSchema = new mongoose.Schema(
  {
    bloodBank: { type: mongoose.Schema.Types.ObjectId, ref: "BloodBank", required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    phone: { type: String, required: true },
    address: { type: String, trim: true, maxlength: 200 }, // present address
    // Donations made before the bank started recording them here (from paper records), so the
    // numbering continues: with 42 earlier, the first record here is the donor's 43rd donation.
    earlierDonations: { type: Number, default: 0, min: 0 },
    lastDonatedAt: Date, // latest recorded donation, kept in step by the records
    totalDonations: { type: Number, default: 0, min: 0 }, // records here (earlierDonations not included)
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

// One entry per phone number in each bank's list
bankDonorSchema.index({ bloodBank: 1, phone: 1 }, { unique: true });
bankDonorSchema.index({ bloodBank: 1, name: 1 });

export default mongoose.model("BankDonor", bankDonorSchema);
