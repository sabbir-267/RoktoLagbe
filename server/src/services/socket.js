import { Server } from "socket.io";
import { userFromToken } from "../middleware/auth.js";
import { parseOrigins } from "../config/security.js";
import Conversation from "../models/Conversation.js";
import Post from "../models/Post.js";

let io = null;

const room = (userId) => `user:${userId}`;
const postRoom = (postId) => `post:${postId}`;
const OBJECT_ID = /^[a-f0-9]{24}$/;
export const MAX_WATCHED_POSTS = 100;

// Valid, distinct post ids from a { postIds } payload (at most `max`)
const postIdsOf = (payload, max = MAX_WATCHED_POSTS) => {
  const list = Array.isArray(payload?.postIds) ? payload.postIds : [];
  return [...new Set(list.filter((id) => typeof id === "string" && OBJECT_ID.test(id)))].slice(0, max);
};

// Real-time delivery for chat. Clients connect with { auth: { token } } and join a
// private room for their own user id; the server only ever emits to those rooms.
export const initSocket = (httpServer) => {
  const allowed = parseOrigins(process.env.CLIENT_URL);
  io = new Server(httpServer, {
    cors: { origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)), credentials: true },
    maxHttpBufferSize: 16 * 1024, // clients only send tiny events; messages go through the REST API
  });

  io.use(async (socket, next) => {
    try {
      const user = await userFromToken(socket.handshake.auth?.token);
      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(room(socket.data.userId));
    socket.data.watched = new Set();

    // News feed live updates: a client watches the post cards it shows. Only posts the user may
    // see (not hidden, unless their own or they are an admin), at most 100 per socket.
    socket.on("post:watch", async (payload, ack) => {
      try {
        const watched = socket.data.watched;
        const wanted = postIdsOf(payload).filter((id) => !watched.has(id));
        const free = MAX_WATCHED_POSTS - watched.size;
        const ids = wanted.slice(0, Math.max(free, 0));
        if (ids.length) {
          const user = socket.data.userId;
          const admin = socket.data.role === "admin";
          const visible = await Post.find({
            _id: { $in: ids },
            ...(admin ? {} : { $or: [{ hidden: { $ne: true } }, { author: user }] }),
          }).select("_id").lean();
          for (const p of visible) {
            if (watched.size >= MAX_WATCHED_POSTS) break;
            watched.add(String(p._id));
            socket.join(postRoom(p._id));
          }
        }
        if (typeof ack === "function") ack({ watching: watched.size });
      } catch {
        if (typeof ack === "function") ack({ watching: socket.data.watched.size });
      }
    });

    socket.on("post:unwatch", (payload, ack) => {
      for (const id of postIdsOf(payload, 1000)) {
        if (socket.data.watched.delete(id)) socket.leave(postRoom(id));
      }
      if (typeof ack === "function") ack({ watching: socket.data.watched.size });
    });

    // "typing" is relayed only to the other person in a conversation the sender belongs to
    socket.on("typing", async (payload) => {
      const { conversationId, to } = payload || {};
      if (!/^[a-f0-9]{24}$/.test(String(conversationId)) || !/^[a-f0-9]{24}$/.test(String(to))) return;
      try {
        const ok = await Conversation.exists({
          _id: conversationId,
          participants: { $all: [socket.data.userId, to] },
          blockedBy: { $size: 0 },
        });
        if (ok) io.to(room(to)).emit("typing", { conversationId });
      } catch {
        /* typing hints are best effort */
      }
    });
  });

  return io;
};

// Safe to call before the socket server exists (e.g. in tests): it just does nothing
export const emitToUser = (userId, event, data) => {
  io?.to(room(String(userId))).emit(event, data);
};

// Live news feed updates to everyone watching a post (post:activity, comment:new, ...)
export const emitToPost = (postId, event, data) => {
  io?.to(postRoom(String(postId))).emit(event, data);
};
