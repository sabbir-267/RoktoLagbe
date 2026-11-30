// models/PostComment.js
// Flat comments on feed posts (no replies). Plain text.
import mongoose from "mongoose";

export const COMMENT_TEXT_MAX = 1000;

const postCommentSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: COMMENT_TEXT_MAX },
  },
  { timestamps: true }
);

postCommentSchema.index({ post: 1, createdAt: 1, _id: 1 });

export default mongoose.model("PostComment", postCommentSchema);
