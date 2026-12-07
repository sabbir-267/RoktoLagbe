// models/BloodRequest.js
import mongoose from "mongoose";

const bloodRequestSchema = new mongoose.Schema(
  {
    requester: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    patientName: { type: String, required: true },
    // The patient's disease or reason for needing blood (e.g. Thalassemia, dengue, surgery).
    // Required by the API for new requests; not by the schema, so older requests still save.
    disease: { type: String, trim: true, maxlength: 120 },
    bloodGroup: {
      type: String,
      enum: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
      required: true,
      index: true,
    },
    component: { type: String, enum: ["whole_blood", "red_cells", "platelets", "plasma"], default: "whole_blood" },
    unitsNeeded: { type: Number, required: true, min: 1 },
    hospital: { type: String, required: true },
    district: { type: String, required: true, index: true },
    location: {
  type: { type: String, enum: ["Point"] },        // no default
  coordinates: { type: [Number], default: undefined }, // [lng, lat]
},
    contactPhone: { type: String, required: true },
    neededBy: { type: Date, required: true },
    notes: String,
    rawText: String, // original free-text message (used by AI parsing)

    urgency: { type: String, enum: ["low", "medium", "high", "critical"], default: "medium" },
    status: {
      type: String,
      enum: ["open", "in_progress", "fulfilled", "cancelled", "expired"],
      default: "open",
      index: true,
    },

    // AI-generated fields
    ai: {
      urgencyScore: Number, // 0-100
      reasoning: String,
      parsedFromText: { type: Boolean, default: false },
    },

    matchedDonors: [
      {
        donor: { type: mongoose.Schema.Types.ObjectId, ref: "DonorProfile" },
        matchScore: Number,
        // "cancelled": the donor had accepted, then the donor or the requester called it off
        response: { type: String, enum: ["pending", "accepted", "declined", "cancelled"], default: "pending" },
        notifiedAt: Date,
        // Two-sided donation confirmation (controllers/requestDonationController.js): the donation
        // is recorded only after BOTH the requester and the donor confirm, in either order.
        requesterConfirmedAt: Date,
        donorConfirmedAt: Date,
        donatedAt: Date, // donation date given by whoever confirmed first
        // Set once both sides confirmed and the donation was recorded (models/Donation.js)
        donation: { type: mongoose.Schema.Types.ObjectId, ref: "Donation" },
        // The requester's rating of the donor, allowed once the donation is recorded
        // (controllers/requestDonationController.js rateDonor). Removed if the donation is undone.
        review: {
          type: new mongoose.Schema(
            {
              stars: { type: Number, min: 1, max: 5, required: true },
              comment: { type: String, trim: true, maxlength: 300 },
              ratedAt: Date,
              updatedAt: Date,
            },
            { _id: false }
          ),
          default: undefined,
        },
        cancelledAt: Date,
        cancelledBy: { type: String, enum: ["requester", "donor"] },
        cancelReason: String,
        // Live trip of an accepted donor (docs/maps-and-live-tracking.md §2).
        // lat/lng/accuracy exist only while status is "on_the_way" and are seen only by
        // the requester, admins and the donor themself (see controllers/tripController.js).
        trip: {
          type: new mongoose.Schema(
            {
              status: { type: String, enum: ["on_the_way", "arrived", "stopped"], required: true },
              startedAt: Date,
              updatedAt: Date, // last location update or status change
              endedAt: Date,
              lat: Number,
              lng: Number,
              accuracy: Number, // metres, from the browser
            },
            { _id: false }
          ),
          default: undefined,
        },
        // "Book a Ride": an Uber/Pathao ride to the hospital for an accepted donor, booked by
        // the requester for the donor or by the donor themself (controllers/rideController.js).
        // Seen only by the requester, admins and that donor.
        ride: {
          type: new mongoose.Schema(
            {
              bookedBy: { type: String, enum: ["requester", "donor"], required: true },
              provider: { type: String, enum: ["uber", "pathao", "other"], required: true },
              status: { type: String, enum: ["booked", "cancelled"], required: true },
              driverName: String,
              driverPhone: String,
              vehicle: String, // e.g. "Toyota Axio, Dhaka Metro Ga 12-3456"
              pickupAddress: String,
              pickupAt: Date,
              note: String,
              bookedAt: Date,
              updatedAt: Date,
              cancelledAt: Date,
              cancelledBy: { type: String, enum: ["requester", "donor"] },
            },
            { _id: false }
          ),
          default: undefined,
        },
      },
    ],
    fulfilledUnits: { type: Number, default: 0 },
    autoNotify: {
      at: Date, // when matching donors were alerted automatically
      notified: Number, // donors alerted in the app
      widened: Boolean, // also searched other districts because none were found nearby
      emailed: Number, // donors also alerted by email (urgent requests only)
    },
  },
  { timestamps: true }
);

bloodRequestSchema.index({ location: "2dsphere" }, { sparse: true });
bloodRequestSchema.index({ status: 1, urgency: 1, neededBy: 1 });

export default mongoose.model("BloodRequest", bloodRequestSchema);