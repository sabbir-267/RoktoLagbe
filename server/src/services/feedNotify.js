// services/feedNotify.js
// In-app notifications (+ socket push) for the news feed. Best effort: a failure here is
// logged and swallowed so it never fails the action that triggered it.
import mongoose from "mongoose";
import Notification from "../models/Notification.js";
import { emitToUser } from "./socket.js";

export const notifyFeed = async (userId, { title, message, link }) => {
  if (!userId) return null;
  try {
    const n = await Notification.create({ user: userId, type: "feed", title, message, link });
    try {
      emitToUser(n.user, "notification:new", { type: "feed", link, notificationId: n._id });
    } catch {
      /* socket pushes are best effort */
    }
    return n;
  } catch (err) {
    console.error("Feed notification failed:", err.message);
    return null;
  }
};

// One UNREAD notification per (user, title, link), updated in place as more people act, e.g.
// "Tisha and 3 others reacted to your post". Once it has been read, the next action creates a
// new one. Updating also moves it to the top of the list (createdAt is refreshed).
export const notifyFeedAggregate = async (userId, { title, message, link }) => {
  if (!userId) return null;
  try {
    const now = new Date();
    const user = new mongoose.Types.ObjectId(String(userId));
    // The native driver is used so createdAt (immutable in Mongoose) can be refreshed
    const n = await Notification.collection.findOneAndUpdate(
      { user, type: "feed", title, link, isRead: false },
      {
        $set: { message, createdAt: now, updatedAt: now },
        $setOnInsert: { user, type: "feed", title, link, isRead: false },
      },
      { upsert: true, returnDocument: "after" }
    );
    const doc = n?.value !== undefined && n?.ok !== undefined ? n.value : n;
    try {
      emitToUser(user, "notification:new", { type: "feed", link, notificationId: doc?._id });
    } catch {
      /* socket pushes are best effort */
    }
    return doc;
  } catch (err) {
    console.error("Feed notification failed:", err.message);
    return null;
  }
};
