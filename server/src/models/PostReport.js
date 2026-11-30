// models/PostReport.js
// A user's report of a feed post for moderation. One report per user per post.
import mongoose from "mongoose";

export const REPORT_REASONS = ["spam", "abuse", "false_info", "selling_blood", "other"];

const postReportSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true }
);

postReportSchema.index({ post: 1, reporter: 1 }, { unique: true });

export default mongoose.model("PostReport", postReportSchema);
