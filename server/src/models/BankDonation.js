// models/BankDonation.js
// A donation by one of a blood bank's own donors (see BankDonor.js), recorded by that bank's staff.
// Name and blood group are copied in, so the record still reads correctly if the donor is edited later.
import mongoose from "mongoose";
import { BLOOD_GROUPS } from "../utils/bloodGroup.js";

const bankDonationSchema = new mongoose.Schema(
  {
    bloodBank: { type: mongoose.Schema.Types.ObjectId, ref: "BloodBank", required: true },
    donor: { type: mongoose.Schema.Types.ObjectId, ref: "BankDonor", required: true, index: true },
    name: { type: String, required: true },
    bloodGroup: { type: String, enum: BLOOD_GROUPS, required: true },
    donatedAt: { type: Date, required: true },
    place: { type: String, required: true, trim: true, maxlength: 160 },
    // Optional picture, stored in MongoDB like profile pictures. Left out of queries unless asked for.
    photo: {
      type: {
        data: Buffer,
        contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"] },
      },
      select: false,
    },
    hasPhoto: { type: Boolean, default: false },
    batch: { type: mongoose.Schema.Types.ObjectId, ref: "InventoryBatch" }, // stock added with this record
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

bankDonationSchema.index({ bloodBank: 1, donatedAt: -1 });

export default mongoose.model("BankDonation", bankDonationSchema);
