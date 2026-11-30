// models/PostReaction.js
// One reaction per user per post. Choosing another type switches it; the same type again removes it.
import mongoose from "mongoose";
import { REACTION_TYPES } from "./Post.js";

const postReactionSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: REACTION_TYPES, required: true },
  },
  { timestamps: true }
);

postReactionSchema.index({ post: 1, user: 1 }, { unique: true });
postReactionSchema.index({ post: 1, createdAt: -1, _id: -1 }); // who reacted, newest first

export default mongoose.model("PostReaction", postReactionSchema);
