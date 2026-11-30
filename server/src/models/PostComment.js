// models/PostComment.js
// Comments on feed posts. A comment is either top-level (parent: null) or a reply to a top-level
// comment; a reply to a reply is attached to the same top-level comment, so threads are one level
// deep. Plain text. `mentions` are users whose "@Name" appears in the text.
import mongoose from "mongoose";

export const COMMENT_TEXT_MAX = 1000;
export const MAX_MENTIONS = 10;

const postCommentSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: COMMENT_TEXT_MAX },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: "PostComment", default: null },
    mentions: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
      validate: { validator: (v) => v.length <= MAX_MENTIONS, message: `At most ${MAX_MENTIONS} mentions` },
    },
    // Denormalized counters, kept up to date with atomic $inc
    likeCount: { type: Number, default: 0, min: 0 },
    replyCount: { type: Number, default: 0, min: 0 }, // top-level comments only
    editedAt: Date,
  },
  { timestamps: true }
);

postCommentSchema.index({ post: 1, createdAt: 1, _id: 1 });
postCommentSchema.index({ post: 1, parent: 1, createdAt: 1, _id: 1 }); // top-level list and replies

export default mongoose.model("PostComment", postCommentSchema);
