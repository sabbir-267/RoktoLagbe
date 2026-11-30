// models/RideRequest.js
// A donor's request for a free ride from a volunteer rider (docs/volunteer-riders.md).
import mongoose from "mongoose";

export const RIDE_STATUSES = ["pending", "accepted", "picked_up", "completed", "declined", "cancelled", "expired"];
export const OPEN_RIDE_STATUSES = ["pending", "accepted", "picked_up"];
export const ACTIVE_RIDE_STATUSES = ["accepted", "picked_up"];
export const RIDE_PENDING_MS = 30 * 60 * 1000; // a pending request expires after 30 minutes

const rideRequestSchema = new mongoose.Schema(
  {
    donor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    rider: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    riderProfile: { type: mongoose.Schema.Types.ObjectId, ref: "RiderProfile", required: true },
    bloodRequest: { type: mongoose.Schema.Types.ObjectId, ref: "BloodRequest", required: true },
    donorBloodGroup: String, // snapshot from the donor profile, shown to the rider
    pickup: {
      address: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
      lat: Number,
      lng: Number,
    },
    pickupAt: { type: Date, default: Date.now },
    note: { type: String, trim: true, maxlength: 300, default: "" },
    status: { type: String, enum: RIDE_STATUSES, default: "pending" },
    respondedAt: Date,
    acceptedAt: Date,
    pickedUpAt: Date,
    completedAt: Date,
    cancelledAt: Date,
    cancelledBy: { type: String, enum: ["donor", "rider", null], default: null },
    cancelReason: { type: String, trim: true, maxlength: 200, default: "" },
    // "<donor>:<bloodRequest>" while the ride is open, removed when it ends: the unique index
    // makes "one open ride request per blood request" hold even under concurrent requests
    openKey: { type: String },
  },
  { timestamps: true }
);

rideRequestSchema.index({ rider: 1, status: 1 });
rideRequestSchema.index({ donor: 1, bloodRequest: 1, status: 1 });
rideRequestSchema.index({ bloodRequest: 1, status: 1 });
rideRequestSchema.index({ openKey: 1 }, { unique: true, sparse: true });

export default mongoose.model("RideRequest", rideRequestSchema);
