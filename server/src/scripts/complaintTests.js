// server/src/scripts/complaintTests.js
//
// The complaint & feedback box: complaints and feedback (with an optional star rating),
// guests and logged-in users, the admin list filter and replies.
//
// Needs the API running (npm run dev). Creates its own "ZZ Complaint" users and
// removes them and their messages at the end.
// Run: npm run test:complaints

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import Complaint from "../models/Complaint.js";
import Notification from "../models/Notification.js";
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

const created = { userIds: [], refs: [] };

const makeUser = async (label, role = "user") => {
  let phone;
  for (let i = 0; i < 50 && !phone; i++) {
    const p = "0199995" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone: p }))) phone = p;
  }
  const user = await User.create({ name: `ZZ Complaint ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role });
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
  const admin = await makeUser("Admin", "admin");

  console.log("— Complaints still work as before —");
  const c = await api("POST", "/api/complaints", user.token, {
    category: "asked_for_money", subject: `ZZ money ${RUN}`, message: "Someone asked me for money before donating blood.",
  });
  check("a complaint without a kind is a complaint (201)", c.status === 201 && c.data?.complaint?.kind === "complaint", JSON.stringify(c.data));
  created.refs.push(c.data?.complaint?.reference);
  const cShort = await api("POST", "/api/complaints", user.token, { kind: "complaint", category: "other", subject: "Short one", message: "Too short." });
  check("complaints still need 20 characters (400)", cShort.status === 400, `status ${cShort.status}`);
  const cRating = await api("POST", "/api/complaints", user.token, {
    kind: "complaint", category: "other", subject: "With stars", message: "A complaint that tries to add stars.", rating: 5,
  });
  check("a complaint can't have a rating (400)", cRating.status === 400, `status ${cRating.status}`);

  console.log("\n— Feedback —");
  const f = await api("POST", "/api/complaints", user.token, {
    kind: "feedback", category: "praise", rating: 5, subject: `ZZ great app ${RUN}`, message: "Found a donor in one hour!",
  });
  check("logged-in user sends feedback with 5 stars (201)",
    f.status === 201 && f.data?.complaint?.kind === "feedback" && f.data.complaint.rating === 5 && /^RL-/.test(f.data.complaint.reference),
    JSON.stringify(f.data));
  created.refs.push(f.data?.complaint?.reference);
  const fNoRating = await api("POST", "/api/complaints", null, {
    kind: "feedback", category: "suggestion", subject: `ZZ dark mode ${RUN}`, message: "Please add dark mode.", contactEmail: "zz@example.com",
  });
  check("a guest sends feedback without a rating (201)", fNoRating.status === 201 && fNoRating.data?.complaint?.rating === null, JSON.stringify(fNoRating.data));
  created.refs.push(fNoRating.data?.complaint?.reference);
  const fWrongCat = await api("POST", "/api/complaints", user.token, {
    kind: "feedback", category: "asked_for_money", subject: "Wrong category", message: "Feedback with a complaint category.",
  });
  check("feedback must use a feedback category (400)", fWrongCat.status === 400, `status ${fWrongCat.status}`);
  const cWrongCat = await api("POST", "/api/complaints", user.token, {
    kind: "complaint", category: "praise", subject: "Wrong category", message: "A complaint with a feedback category here.",
  });
  check("a complaint must use a complaint category (400)", cWrongCat.status === 400, `status ${cWrongCat.status}`);
  const fBadRating = await api("POST", "/api/complaints", user.token, {
    kind: "feedback", category: "praise", rating: 9, subject: "Too many stars", message: "Nine stars please!",
  });
  check("rating must be 1 to 5 (400)", fBadRating.status === 400, `status ${fBadRating.status}`);
  const fGuestNoContact = await api("POST", "/api/complaints", null, {
    kind: "feedback", category: "general_feedback", subject: "No contact", message: "Guest without contact.",
  });
  check("guests still need a phone or email (400)", fGuestNoContact.status === 400, `status ${fGuestNoContact.status}`);

  console.log("\n— Lists and replies —");
  const mine = await api("GET", "/api/complaints/mine", user.token);
  const kinds = (mine.data?.complaints || []).map((x) => x.kind).sort().join(",");
  check("'mine' shows both the complaint and the feedback", kinds === "complaint,feedback", kinds);
  const onlyFb = await api("GET", `/api/complaints?kind=feedback&q=${RUN}`, admin.token);
  check("admin can filter to feedback only", onlyFb.status === 200 && onlyFb.data?.total === 2 && onlyFb.data.complaints.every((x) => x.kind === "feedback"), JSON.stringify(onlyFb.data?.complaints?.map((x) => x.kind)));
  const onlyC = await api("GET", `/api/complaints?kind=complaint&q=${RUN}`, admin.token);
  check("admin can filter to complaints only", onlyC.data?.total === 1 && onlyC.data.complaints[0].kind === "complaint", JSON.stringify(onlyC.data));
  const all = await api("GET", `/api/complaints?q=${RUN}`, admin.token);
  check("admin sees everything without a filter", all.data?.total === 3, `total ${all.data?.total}`);
  const reply = await api("PATCH", `/api/complaints/${f.data?.complaint?.id}`, admin.token, { status: "resolved", adminNote: "Thank you!" });
  check("admin replies to feedback (200)", reply.status === 200 && reply.data?.complaint?.adminNote === "Thank you!", `status ${reply.status}`);
  const note = await Notification.findOne({ user: user.id }).sort({ createdAt: -1 }).lean();
  check("the user is told about the reply to their feedback", /feedback/.test(note?.title || "") && /feedback/.test(note?.message || ""), JSON.stringify(note));
};

const cleanup = async () => {
  try {
    const refs = created.refs.filter(Boolean);
    const [c, n, u] = await Promise.all([
      Complaint.deleteMany({ $or: [{ reference: { $in: refs } }, { subject: new RegExp(RUN) }] }),
      Notification.deleteMany({ user: { $in: created.userIds } }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ Complaint / }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${c.deletedCount} messages, ${n.deletedCount} notifications`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Complaint ... ${RUN}" data manually):`, err.message);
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
