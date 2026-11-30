// services/feedNotify.js
// In-app notifications (+ socket push) for the news feed. Best effort: a failure here is
// logged and swallowed so it never fails the action that triggered it.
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
