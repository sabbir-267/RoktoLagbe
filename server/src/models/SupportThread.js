import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

// A user's live-chat thread with "Rokto Lagbe Support" (the admin team). One per user.
// Users never see which admin replied; admins do (SupportMessage.sender).
const supportThreadSchema = new mongoose.Schema(
  {
    user: { type: ObjectId, ref: "User", required: true, unique: true },
    status: { type: String, enum: ["open", "closed"], default: "open", index: true },
    lastMessage: {
      text: String,
      fromSupport: Boolean,
      at: Date,
    },
    unreadUser: { type: Number, default: 0 }, // support replies the user hasn't read
    unreadAdmin: { type: Number, default: 0 }, // user messages no admin has read
    userReadAt: Date, // shown as "Seen" to admins
    adminReadAt: Date, // shown as "Seen" to the user
    closedAt: Date,
  },
  { timestamps: true }
);

supportThreadSchema.index({ "lastMessage.at": -1 });

export default mongoose.model("SupportThread", supportThreadSchema);
