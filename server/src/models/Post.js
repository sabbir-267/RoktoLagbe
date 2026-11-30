// models/Post.js
// News feed ("Stories") posts: donation experiences, thank-yous, awareness posts and questions.
// Plain text only, plus one optional photo. A post can also re-share another post (sharedPost),
// which always points at the ORIGINAL post (sharing a share re-shares the original).
import mongoose from "mongoose";

export const POST_KINDS = ["experience", "thanks", "awareness", "question"];
export const REACTION_TYPES = ["love", "support", "inspired"];
export const POST_TEXT_MAX = 2000;

const postSchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: POST_KINDS, default: "experience" },
    text: { type: String, trim: true, maxlength: POST_TEXT_MAX, default: "" },
    // Site path of the photo: /api/posts/images/<imageId>
    image: { type: String, match: /^\/api\/posts\/images\/[a-f0-9]{24}$/ },
    sharedPost: { type: mongoose.Schema.Types.ObjectId, ref: "Post", index: true },
    // Denormalized counters, kept up to date with atomic $inc
    reactionCounts: {
      love: { type: Number, default: 0, min: 0 },
      support: { type: Number, default: 0, min: 0 },
      inspired: { type: Number, default: 0, min: 0 },
    },
    commentCount: { type: Number, default: 0, min: 0 },
    shareCount: { type: Number, default: 0, min: 0 },
    hidden: { type: Boolean, default: false },
    reportCount: { type: Number, default: 0, min: 0 },
    editedAt: Date,
  },
  { timestamps: true }
);

postSchema.index({ createdAt: -1, _id: -1 }); // the feed
postSchema.index({ author: 1, createdAt: -1, _id: -1 }); // a person's posts
postSchema.index({ reportCount: -1, createdAt: -1 }); // moderation

export default mongoose.model("Post", postSchema);
