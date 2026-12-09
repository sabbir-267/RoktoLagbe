// server/src/scripts/supportTests.js
//
// Live support chat: a user talks to "Rokto Lagbe Support", any admin can reply, and the user
// never learns which admin it was.
//
// Needs the API running (npm run dev). Creates its own "ZZ Support" users and removes them,
// their chats and notifications at the end.
// Run: npm run test:support

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import SupportThread from "../models/SupportThread.js";
import SupportMessage from "../models/SupportMessage.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${!ok && detail ? `\n     → ${detail}` : ""}`);
};

const api = async (method, path, token, body) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (res.status === 429) throw new Error(`Rate limited (429) on ${method} ${path}. Restart the server.`);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
};

const created = { userIds: [] };

const makeUser = async (label, role = "user") => {
  let phone;
  for (let i = 0; i < 50 && !phone; i++) {
    const p = "0199995" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone: p }))) phone = p;
  }
  const user = await User.create({ name: `ZZ Support ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status}`);
  return { id: String(user._id), token: r.data.token };
};


const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const user = await makeUser("User");
  const other = await makeUser("Other");
  const admin1 = await makeUser("AdminOne", "admin");
  const admin2 = await makeUser("AdminTwo", "admin");
  const admin1Name = `ZZ Support AdminOne ${RUN}`;
  const admin2Name = `ZZ Support AdminTwo ${RUN}`;
  const leaks = (data) => {
    const s = JSON.stringify(data);
    return s.includes(admin1.id) || s.includes(admin2.id) || s.includes("AdminOne") || s.includes("AdminTwo");
  };

  console.log("— A user starts a chat —");
  const empty = await api("GET", "/api/support", user.token);
  check("before the first message the chat is empty (200)", empty.status === 200 && empty.data?.messages?.length === 0 && empty.data.thread.status === "open", JSON.stringify(empty.data));
  const guest = await api("GET", "/api/support");
  check("guests can't open support chat (401)", guest.status === 401, `status ${guest.status}`);
  const blank = await api("POST", "/api/support/messages", user.token, { text: "   " });
  check("an empty message is refused (400)", blank.status === 400, `status ${blank.status}`);
  const m1 = await api("POST", "/api/support/messages", user.token, { text: "Hi, how do I add a pickup location?" });
  check("the user sends a message (201)", m1.status === 201 && m1.data?.message?.from === "me", JSON.stringify(m1.data));

  console.log("\n— Admins see every chat —");
  const list = await api("GET", "/api/support/admin/threads", admin1.token);
  const t = list.data?.threads?.find((x) => x.user?.id === user.id);
  check("the chat is in the admins' inbox, waiting (unread 1)", list.status === 200 && t?.unread === 1 && t.lastMessage?.text.startsWith("Hi,"), JSON.stringify(list.data));
  const both = await api("GET", "/api/support/admin/threads", admin2.token);
  check("  every admin sees it", both.data?.threads?.some((x) => x.id === t?.id));
  const waiting = await api("GET", "/api/support/admin/unread", admin1.token);
  check("  and it counts as waiting", waiting.data?.unreadThreads >= 1, JSON.stringify(waiting.data));
  for (const [who, tok] of [["a normal user", user.token], ["another user", other.token]]) {
    const r = await api("GET", "/api/support/admin/threads", tok);
    check(`${who} can't open the admin inbox (403)`, r.status === 403, `status ${r.status}`);
    const r2 = await api("POST", `/api/support/admin/threads/${t?.id}/messages`, tok, { text: "pretending to be support" });
    check(`${who} can't reply as support (403)`, r2.status === 403, `status ${r2.status}`);
  }
  const otherView = await api("GET", "/api/support", other.token);
  check("another user's support chat doesn't show this conversation", otherView.data?.messages?.length === 0, JSON.stringify(otherView.data));

  console.log("\n— Admins reply as Rokto Lagbe Support —");
  const read = await api("PATCH", `/api/support/admin/threads/${t?.id}/read`, admin1.token);
  check("an admin opens the chat (read)", read.status === 200 && read.data?.thread?.unread === 0, JSON.stringify(read.data));
  const r1 = await api("POST", `/api/support/admin/threads/${t?.id}/messages`, admin1.token, { text: "Go to Orders, then Sales." });
  check("admin one replies (201); admins see who replied", r1.status === 201 && r1.data?.message?.by === admin1Name, JSON.stringify(r1.data));
  const r2 = await api("POST", `/api/support/admin/threads/${t?.id}/messages`, admin2.token, { text: "Anything else we can help with?" });
  check("admin two replies in the same chat (201)", r2.status === 201 && r2.data?.message?.by === admin2Name, JSON.stringify(r2.data));
  const adminView = await api("GET", `/api/support/admin/threads/${t?.id}`, admin1.token);
  check("  the admin view shows all three messages in order", adminView.data?.messages?.map((m) => m.from).join(",") === "user,support,support", JSON.stringify(adminView.data?.messages));

  const mine = await api("GET", "/api/support", user.token);
  check("the user sees both replies from support", mine.data?.messages?.map((m) => m.from).join(",") === "me,support,support", JSON.stringify(mine.data?.messages));
  check("  with no admin id or name anywhere", !leaks(mine.data) && mine.data.messages.every((m) => !("by" in m) && !("sender" in m)), JSON.stringify(mine.data));
  check("  their message shows as seen", mine.data?.thread?.seenAt && new Date(mine.data.thread.seenAt) >= new Date(m1.data?.message?.createdAt), JSON.stringify(mine.data?.thread));
  const unread = await api("GET", "/api/support/unread", user.token);
  check("  2 unread replies", unread.data?.unread === 2, JSON.stringify(unread.data));
  const notes = await Notification.find({ user: user.id, link: "/support" }).lean();
  check("  one bell notification, not one per reply", notes.length === 1 && notes[0].title === "Rokto Lagbe Support replied", JSON.stringify(notes));
  check("  the notification doesn't name the admin", !leaks(notes), JSON.stringify(notes));
  await api("PATCH", "/api/support/read", user.token);
  const unread2 = await api("GET", "/api/support/unread", user.token);
  check("reading the chat clears the unread count", unread2.data?.unread === 0, JSON.stringify(unread2.data));
  const seenByUser = (await api("GET", `/api/support/admin/threads/${t?.id}`, admin1.token)).data?.thread;
  check("  admins see that the user has read it", seenByUser?.seenAt && new Date(seenByUser.seenAt) >= new Date(r2.data?.message?.createdAt), JSON.stringify(seenByUser));

  console.log("\n— Closing and reopening —");
  const close = await api("PATCH", `/api/support/admin/threads/${t?.id}/status`, admin1.token, { status: "closed" });
  check("an admin closes the chat", close.status === 200 && close.data?.thread?.status === "closed", JSON.stringify(close.data));
  const userClosed = await api("GET", "/api/support", user.token);
  check("  the user sees it closed", userClosed.data?.thread?.status === "closed");
  const closedList = await api("GET", "/api/support/admin/threads?status=closed", admin1.token);
  check("  it is in the closed list", closedList.data?.threads?.some((x) => x.id === t?.id));
  const again = await api("POST", "/api/support/messages", user.token, { text: "One more question please" });
  check("a new message from the user reopens it", again.status === 201 && again.data?.thread?.status === "open", JSON.stringify(again.data));
  const search = await api("GET", `/api/support/admin/threads?q=${encodeURIComponent(`User ${RUN}`)}`, admin1.token);
  check("admins can search chats by the person's name", search.data?.threads?.length === 1 && search.data.threads[0].id === t?.id, JSON.stringify(search.data?.threads?.map((x) => x.user?.name)));
  const bad = await api("PATCH", `/api/support/admin/threads/${t?.id}/status`, admin1.token, { status: "deleted" });
  check("an unknown status is refused (400)", bad.status === 400, `status ${bad.status}`);
};

const cleanup = async () => {
  try {
    const threads = await SupportThread.find({ user: { $in: created.userIds } }).select("_id").lean();
    const [m, th, n, u] = await Promise.all([
      SupportMessage.deleteMany({ thread: { $in: threads.map((x) => x._id) } }),
      SupportThread.deleteMany({ user: { $in: created.userIds } }),
      Notification.deleteMany({ user: { $in: created.userIds } }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ Support / }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${th.deletedCount} chats, ${m.deletedCount} messages, ${n.deletedCount} notifications`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Support ... ${RUN}" data manually):`, err.message);
  }
};

try {
  await run();
} catch (err) {
  failed++;
  console.error("\n💥 Test run aborted:", err.message);
} finally {
  if (mongoose.connection.readyState === 1) {
    await cleanup();
    await mongoose.disconnect();
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
