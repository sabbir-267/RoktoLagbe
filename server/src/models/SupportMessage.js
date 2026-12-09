import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

const supportMessageSchema = new mongoose.Schema(
  {
    thread: { type: ObjectId, ref: "SupportThread", required: true },
    fromSupport: { type: Boolean, required: true },
    sender: { type: ObjectId, ref: "User", required: true }, // the admin's id is kept for admins only
    text: { type: String, required: true, maxlength: 2000 },
  },
  { timestamps: true }
);

supportMessageSchema.index({ thread: 1, createdAt: -1 });

export default mongoose.model("SupportMessage", supportMessageSchema);
