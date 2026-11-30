// models/CommentLike.js
// One like per user per feed comment. `post` is kept so deleting a post can remove its likes.
import mongoose from "mongoose";

const commentLikeSchema = new mongoose.Schema(
  {
    comment: { type: mongoose.Schema.Types.ObjectId, ref: "PostComment", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", index: true },
  },
  { timestamps: true }
);

commentLikeSchema.index({ comment: 1, user: 1 }, { unique: true });

export default mongoose.model("CommentLike", commentLikeSchema);
