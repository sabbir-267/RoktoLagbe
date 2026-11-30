// models/RiderProfile.js
// A volunteer rider who gives donors free rides to the hospital (docs/volunteer-riders.md).
// Being a rider does not change User.role: the capability is an approved RiderProfile.
import mongoose from "mongoose";

export const VEHICLE_TYPES = ["motorbike", "car", "cng", "rickshaw", "bicycle"];
// Vehicles that need a registration plate and a driving licence
export const LICENSED_VEHICLES = ["motorbike", "car", "cng"];
export const RIDER_STATUSES = ["pending", "approved", "rejected", "suspended"];
export const VEHICLE_NUMBER_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} \-/.]*$/u;
export const LICENSE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 \-/]*$/;

const riderProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    vehicleType: { type: String, enum: VEHICLE_TYPES, required: true },
    vehicleNumber: { type: String, trim: true, uppercase: true, maxlength: 20, default: "" },
    // Driving licence number: only the rider and admins ever see it
    licenseNo: { type: String, trim: true, maxlength: 30, default: "" },
    district: { type: String, required: true, trim: true },
    area: { type: String, trim: true, maxlength: 80, default: "" },
    // Base location; the exact point is never shown to anyone else
    location: {
      type: { type: String, enum: ["Point"] },
      coordinates: { type: [Number], default: undefined }, // [lng, lat]
    },
    serviceRadiusKm: { type: Number, min: 1, max: 50, default: 10 },
    seats: { type: Number, min: 1, max: 4, default: 1 },
    status: { type: String, enum: RIDER_STATUSES, default: "pending" },
    reviewNote: { type: String, trim: true, maxlength: 300, default: "" },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reviewedAt: Date,
    isAvailable: { type: Boolean, default: false },
    availableUntil: Date,
    completedRides: { type: Number, default: 0, min: 0 },
    // Lock that guarantees at most one accepted/picked-up ride at a time (set on accept with
    // a conditional update, cleared when that ride ends). Internal.
    activeRide: { type: mongoose.Schema.Types.ObjectId, ref: "RideRequest", default: null },
  },
  { timestamps: true }
);

riderProfileSchema.index({ location: "2dsphere" }, { sparse: true });
riderProfileSchema.index({ status: 1, isAvailable: 1, district: 1 });

export default mongoose.model("RiderProfile", riderProfileSchema);
