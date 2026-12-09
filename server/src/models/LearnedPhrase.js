import mongoose from "mongoose";

// A new way of asking an existing question, learned from users: when someone gives a
// 👍 to an offline answer, their wording becomes a training example for that intent.
// A 👎 on an answer reached through a learned phrase switches the phrase off again.
const learnedPhraseSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, maxlength: 300 },
    normalized: { type: String, required: true, unique: true, maxlength: 300 },
    intent: { type: String, required: true }, // a knowledge.js intent id, or learned_<answer id>
    votes: { type: Number, default: 1 },
    downVotes: { type: Number, default: 0 },
    source: { type: String, enum: ["user", "admin"], default: "user" },
    active: { type: Boolean, default: true, index: true },
    learnedFrom: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export default mongoose.model("LearnedPhrase", learnedPhraseSchema);
