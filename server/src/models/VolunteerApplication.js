import mongoose from "mongoose";

// Someone who wants to volunteer with Bondhu Britto Foundation (BBF), RoktoLagbe's parent organisation.
// Each application is emailed to BBF and kept here too, so none is lost if an email fails.
export const VOLUNTEER_INTERESTS = [
  "child_education", "winter_clothes", "festival_relief", "disaster_relief", "blood_camps", "patient_support", "awareness",
  "donor_management", "emergency_response", "social_media", "fundraising", "event_management", "tech",
];
export const VOLUNTEER_AVAILABILITY = ["weekdays", "weekends", "evenings", "anytime"];
export const VOLUNTEER_OCCUPATIONS = ["student", "job", "business", "other"];
export const VOLUNTEER_STATUSES = ["new", "contacted", "accepted", "declined"];

const volunteerSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    gender: { type: String, enum: ["male", "female", "other", ""], default: "" },
    age: { type: Number, min: 14, max: 90 },
    bloodGroup: { type: String, trim: true, maxlength: 4 },
    district: { type: String, required: true, trim: true, maxlength: 60 },
    area: { type: String, trim: true, maxlength: 120 },
    occupation: { type: String, enum: VOLUNTEER_OCCUPATIONS, required: true },
    institution: { type: String, trim: true, maxlength: 120 },
    interests: { type: [{ type: String, enum: VOLUNTEER_INTERESTS }], default: [] },
    availability: { type: String, enum: VOLUNTEER_AVAILABILITY, required: true },
    motivation: { type: String, required: true, trim: true, maxlength: 1000 },
    experience: { type: String, trim: true, maxlength: 600 },
    status: { type: String, enum: VOLUNTEER_STATUSES, default: "new", index: true },
    emailedToBbf: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model("VolunteerApplication", volunteerSchema);
