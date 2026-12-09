import mongoose from "mongoose";

// An answer an admin taught the assistant, usually for questions users asked that it
// couldn't answer. It becomes a new intent for the offline model (examples = the
// questions) and is added to the AI assistant's knowledge.
const learnedAnswerSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    examples: { type: [{ type: String, maxlength: 300 }], default: [] },
    answer: {
      en: { type: String, trim: true, maxlength: 2000, default: "" },
      bn: { type: String, trim: true, maxlength: 2000, default: "" },
    },
    active: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    timesUsed: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export default mongoose.model("LearnedAnswer", learnedAnswerSchema);
