// models/BloodBank.js
import mongoose from "mongoose";

const bloodBankSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    licenseNo: { type: String, unique: true, sparse: true },
    phone: { type: String, required: true },
    email: String,
    division: String,
    district: { type: String, required: true, index: true },
    address: String,
    location: {
  type: { type: String, enum: ["Point"] },        // no default
  coordinates: { type: [Number], default: undefined }, // [lng, lat]
},
    openingHours: String,
    is24Hours: { type: Boolean, default: false },
    isApproved: { type: Boolean, default: false }, // admin approval
    // Donations of the bank's own donors made before it kept records here, so a record's
    // serial (#) can carry on from paper records (staff set it, e.g. "this was our 130th")
    earlierDonorDonations: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

bloodBankSchema.index({ location: "2dsphere" }, { sparse: true });

export default mongoose.model("BloodBank", bloodBankSchema);