// models/PostImage.js
// Photos attached to feed posts, stored in MongoDB like profile pictures (see Avatar.js).
// Uploaded first (owner set, no post), then attached when the post is created.
import mongoose from "mongoose";

const postImageSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    data: { type: Buffer, required: true },
    contentType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", index: true },
  },
  { timestamps: true }
);

export default mongoose.model("PostImage", postImageSchema);
