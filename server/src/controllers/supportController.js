import SupportThread from "../models/SupportThread.js";
import SupportMessage from "../models/SupportMessage.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { emitToUser } from "../services/socket.js";

// Live chat between a user and "Rokto Lagbe Support". Every admin sees every thread and can reply;
// the user only ever sees "Rokto Lagbe Support", never which admin it was.

const PREVIEW_LEN = 140;
const PAGE = 40;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// What the user sees: no admin ids or names
const toUserMessage = (m) => ({
  id: m._id,
  from: m.fromSupport ? "support" : "me",
  text: m.text,
  createdAt: m.createdAt,
});
const toUserThread = (t) => ({
  status: t?.status || "open",
  unread: t?.unreadUser || 0,
  seenAt: t?.adminReadAt || null, // the user's messages up to here have been read by support
});

// What admins see: who replied, and the user's details
const toAdminMessage = (m) => ({
  id: m._id,
  from: m.fromSupport ? "support" : "user",
  text: m.text,
  createdAt: m.createdAt,
  by: m.fromSupport ? m.sender?.name || "Admin" : undefined,
});
const toAdminThread = (t) => ({
  id: t._id,
  user: t.user?._id
    ? { id: t.user._id, name: t.user.name, avatar: t.user.avatar, phone: t.user.phone, email: t.user.email, role: t.user.role }
    : null,
  status: t.status,
  lastMessage: t.lastMessage?.at ? t.lastMessage : null,
  unread: t.unreadAdmin || 0,
  seenAt: t.userReadAt || null,
  createdAt: t.createdAt,
});

const USER_FIELDS = "name avatar phone email role";

const adminIds = async () => (await User.find({ role: "admin", isActive: { $ne: false } }).select("_id").lean()).map((u) => u._id);
const toAdmins = async (event, data) => {
  for (const id of await adminIds()) emitToUser(id, event, data);
};

const page = async (threadId, before) => {
  const filter = { thread: threadId };
  if (before) filter.createdAt = { $lt: new Date(before) };
  const rows = await SupportMessage.find(filter).sort({ createdAt: -1 }).limit(PAGE + 1).populate("sender", "name").lean();
  return { rows: rows.slice(0, PAGE).reverse(), hasMore: rows.length > PAGE };
};

// ---------- User side ----------

// GET /api/support?before=
export const getMySupport = asyncHandler(async (req, res) => {
  const thread = await SupportThread.findOne({ user: req.user._id }).lean();
  if (!thread) return res.json({ success: true, thread: toUserThread(null), messages: [], hasMore: false });
  const { rows, hasMore } = await page(thread._id, req.query.before);
  res.json({ success: true, thread: toUserThread(thread), messages: rows.map(toUserMessage), hasMore });
});

// GET /api/support/unread
export const mySupportUnread = asyncHandler(async (req, res) => {
  const thread = await SupportThread.findOne({ user: req.user._id }).select("unreadUser").lean();
  res.json({ success: true, unread: thread?.unreadUser || 0 });
});

// POST /api/support/messages   { text }   Starts the thread on the first message; reopens a closed one
export const sendToSupport = asyncHandler(async (req, res) => {
  const text = req.body.text.trim();
  const thread = await SupportThread.findOneAndUpdate(
    { user: req.user._id },
    { $setOnInsert: { user: req.user._id } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const message = await SupportMessage.create({ thread: thread._id, fromSupport: false, sender: req.user._id, text });
  const updated = await SupportThread.findByIdAndUpdate(
    thread._id,
    {
      $set: {
        status: "open",
        lastMessage: { text: text.slice(0, PREVIEW_LEN), fromSupport: false, at: message.createdAt },
        unreadUser: 0,
        userReadAt: message.createdAt,
      },
      $unset: { closedAt: 1 },
      $inc: { unreadAdmin: 1 },
    },
    { new: true }
  ).populate("user", USER_FIELDS);

  emitToUser(req.user._id, "support:message", { message: toUserMessage(message), thread: toUserThread(updated) });
  await toAdmins("support:admin", { thread: toAdminThread(updated), message: toAdminMessage(message) });
  res.status(201).json({ success: true, message: toUserMessage(message), thread: toUserThread(updated) });
});

// PATCH /api/support/read
export const readMySupport = asyncHandler(async (req, res) => {
  const updated = await SupportThread.findOneAndUpdate(
    { user: req.user._id },
    { $set: { unreadUser: 0, userReadAt: new Date() } },
    { new: true }
  ).populate("user", USER_FIELDS);
  if (updated) {
    emitToUser(req.user._id, "support:read", { thread: toUserThread(updated) });
    await toAdmins("support:admin", { thread: toAdminThread(updated) });
  }
  res.json({ success: true });
});

// ---------- Admin side ----------

const loadThread = async (id) => {
  const t = await SupportThread.findById(id).populate("user", USER_FIELDS);
  if (!t) throw new ApiError(404, "Support chat not found");
  return t;
};

// GET /api/support/admin/threads?status=&q=&page=
export const listSupportThreads = asyncHandler(async (req, res) => {
  const pageNo = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 30;
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const q = req.query.q?.trim();
  if (q) {
    const users = await User.find({
      $or: [{ name: new RegExp(escapeRegex(q), "i") }, { phone: new RegExp(escapeRegex(q)) }, { email: new RegExp(escapeRegex(q), "i") }],
    }).select("_id").limit(200).lean();
    filter.user = { $in: users.map((u) => u._id) };
  }
  const [threads, total, unreadRow] = await Promise.all([
    SupportThread.find(filter).sort({ unreadAdmin: -1, "lastMessage.at": -1 }).skip((pageNo - 1) * limit).limit(limit).populate("user", USER_FIELDS),
    SupportThread.countDocuments(filter),
    SupportThread.aggregate([{ $match: { unreadAdmin: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: 1 } } }]),
  ]);
  res.json({
    success: true,
    threads: threads.map(toAdminThread),
    total,
    pages: Math.max(Math.ceil(total / limit), 1),
    unreadThreads: unreadRow[0]?.n || 0,
  });
});

// GET /api/support/admin/unread   Number of chats waiting for an admin
export const supportAdminUnread = asyncHandler(async (req, res) => {
  res.json({ success: true, unreadThreads: await SupportThread.countDocuments({ unreadAdmin: { $gt: 0 } }) });
});

// GET /api/support/admin/threads/:id?before=
export const getSupportThread = asyncHandler(async (req, res) => {
  const thread = await loadThread(req.params.id);
  const { rows, hasMore } = await page(thread._id, req.query.before);
  res.json({ success: true, thread: toAdminThread(thread), messages: rows.map(toAdminMessage), hasMore });
});

// POST /api/support/admin/threads/:id/messages   { text }   Sent as "Rokto Lagbe Support"
export const replyToSupport = asyncHandler(async (req, res) => {
  const thread = await loadThread(req.params.id);
  if (!thread.user) throw new ApiError(410, "This person's account no longer exists");
  const text = req.body.text.trim();
  const message = await SupportMessage.create({ thread: thread._id, fromSupport: true, sender: req.user._id, text });
  const updated = await SupportThread.findByIdAndUpdate(
    thread._id,
    {
      $set: {
        status: "open",
        lastMessage: { text: text.slice(0, PREVIEW_LEN), fromSupport: true, at: message.createdAt },
        unreadAdmin: 0,
        adminReadAt: message.createdAt,
      },
      $unset: { closedAt: 1 },
      $inc: { unreadUser: 1 },
    },
    { new: true }
  ).populate("user", USER_FIELDS);

  emitToUser(updated.user._id, "support:message", { message: toUserMessage(message), thread: toUserThread(updated) });
  // One bell notification until they read it, not one per message
  const pending = await Notification.exists({ user: updated.user._id, link: "/support", isRead: false });
  if (!pending) {
    const n = await Notification.create({
      user: updated.user._id,
      type: "system",
      title: "Rokto Lagbe Support replied",
      message: text.slice(0, PREVIEW_LEN),
      link: "/support",
    });
    emitToUser(updated.user._id, "notification:new", { type: "system", link: "/support", notificationId: n._id });
  }
  const forAdmins = toAdminMessage({ ...message.toObject(), sender: { name: req.user.name } });
  await toAdmins("support:admin", { thread: toAdminThread(updated), message: forAdmins });
  res.status(201).json({ success: true, message: forAdmins, thread: toAdminThread(updated) });
});

// PATCH /api/support/admin/threads/:id/read
export const readSupportThread = asyncHandler(async (req, res) => {
  const thread = await loadThread(req.params.id);
  const updated = await SupportThread.findByIdAndUpdate(
    thread._id,
    { $set: { unreadAdmin: 0, adminReadAt: new Date() } },
    { new: true }
  ).populate("user", USER_FIELDS);
  if (updated.user) emitToUser(updated.user._id, "support:read", { thread: toUserThread(updated) });
  await toAdmins("support:admin", { thread: toAdminThread(updated) });
  res.json({ success: true, thread: toAdminThread(updated) });
});

// PATCH /api/support/admin/threads/:id/status   { status: "open" | "closed" }
export const setSupportStatus = asyncHandler(async (req, res) => {
  const thread = await loadThread(req.params.id);
  const closed = req.body.status === "closed";
  const updated = await SupportThread.findByIdAndUpdate(
    thread._id,
    closed ? { $set: { status: "closed", closedAt: new Date() } } : { $set: { status: "open" }, $unset: { closedAt: 1 } },
    { new: true }
  ).populate("user", USER_FIELDS);
  if (updated.user) emitToUser(updated.user._id, "support:read", { thread: toUserThread(updated) });
  await toAdmins("support:admin", { thread: toAdminThread(updated) });
  res.json({ success: true, thread: toAdminThread(updated) });
});
