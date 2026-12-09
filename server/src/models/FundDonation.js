import crypto from "crypto";
import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

// Lifeline Fund: money given for RoktoLagbe's public welfare work.
// For now the donor sends the money with their own bKash/Nagad/Rocket/bank app and reports it here;
// an admin checks the transaction and confirms it. "online" is reserved for a payment gateway later.
export const FUND_METHODS = ["bkash", "nagad", "rocket", "bank"];
export const FUND_PURPOSES = ["where_needed", "thalassemia", "blood_camps", "emergency", "awareness", "platform", "hosting"];
export const FUND_STATUSES = ["pending", "confirmed", "rejected"];
export const FUND_MIN = 10;
export const FUND_MAX = 1000000;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const makeFundReference = () => {
  let code = "";
  for (const b of crypto.randomBytes(6)) code += ALPHABET[b % ALPHABET.length];
  return `LF-${code}`;
};

const fundDonationSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, default: makeFundReference },
    donor: { type: ObjectId, ref: "User", index: true }, // when logged in
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    anonymous: { type: Boolean, default: false }, // hide the name on the public supporters list
    amount: { type: Number, required: true, min: FUND_MIN, max: FUND_MAX },
    method: { type: String, enum: [...FUND_METHODS, "online"], required: true },
    senderAccount: { type: String, trim: true, maxlength: 40 }, // the number/account it was sent from
    transactionId: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    purpose: { type: String, enum: FUND_PURPOSES, default: "where_needed" },
    message: { type: String, trim: true, maxlength: 300 },
    status: { type: String, enum: FUND_STATUSES, default: "pending", index: true },
    reviewedBy: { type: ObjectId, ref: "User" },
    reviewedAt: Date,
    adminNote: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true }
);

// The same transaction can't be reported twice
fundDonationSchema.index({ method: 1, transactionId: 1 }, { unique: true });
fundDonationSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model("FundDonation", fundDonationSchema);
