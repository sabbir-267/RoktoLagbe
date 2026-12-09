import mongoose from "mongoose";

// One question asked to the RoktoLagbe assistant and the reply it got. These are the
// assistant's learning material: 👍/👎 feedback teaches it new phrasings, and questions
// it couldn't answer are shown to admins to teach. Phone numbers and emails are masked
// before saving, and logs are deleted after 180 days.
export const LOG_STATUSES = ["open", "taught", "ignored"];

const assistantLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    question: { type: String, required: true, maxlength: 1000 },
    normalized: { type: String, maxlength: 1000, index: true }, // lower-case, single spaces; groups repeats
    reply: { type: String, maxlength: 4000, default: "" },
    lang: { type: String, enum: ["en", "bn"], default: "en" },
    engine: { type: String, enum: ["ai", "offline"], required: true },
    // What the offline model thinks the question is about (also worked out for AI replies)
    intent: { type: String, default: null },
    confidence: { type: Number, default: 0 },
    understood: { type: Boolean, default: true }, // false = the offline model had no confident match
    feedback: { type: String, enum: ["up", "down", null], default: null },
    feedbackAt: Date,
    learned: { type: Boolean, default: false }, // its phrasing was added to the model
    status: { type: String, enum: LOG_STATUSES, default: "open", index: true },
    token: { type: String, select: false }, // lets the asker (also guests) rate this reply
  },
  { timestamps: true }
);

assistantLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });
assistantLogSchema.index({ feedback: 1, status: 1, createdAt: -1 });

export default mongoose.model("AssistantLog", assistantLogSchema);
