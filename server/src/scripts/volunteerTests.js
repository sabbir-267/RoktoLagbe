// server/src/scripts/volunteerTests.js
//
// Volunteer applications for Bondhu Britto Foundation: saved, emailed to BBF, and listed for admins.
//
// Needs the API running. So that tests don't email BBF for real, start it with a test address:
//   BBF_VOLUNTEER_EMAIL=bbf@example.test npm run dev
// Run: npm run test:volunteer

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import VolunteerApplication from "../models/VolunteerApplication.js";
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
  const user = await User.create({ name: `ZZ Volunteer ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status}`);
  return { id: String(user._id), token: r.data.token };
};




const good = (extra = {}) => ({
  name: `ZZ Volunteer Guest ${RUN}`, phone: "+880 1712-345678", email: "volunteer@example.com", gender: "female", age: 21,
  bloodGroup: "B+", district: "dhaka", area: "Mirpur 10", occupation: "student", institution: "Dhaka University",
  interests: ["blood_camps", "social_media"], availability: "weekends",
  motivation: "I want to help people find blood quickly in emergencies.", ...extra,
});

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();
  const user = await makeUser("User");
  const admin = await makeUser("Admin", "admin");

  console.log("— Applying —");
  const g = await api("POST", "/api/volunteers", null, good());
  check("a guest applies to volunteer with BBF (201)", g.status === 201, JSON.stringify(g.data));
  const saved = await VolunteerApplication.findById(g.data?.application?.id).lean();
  check("  it is saved with a clean phone number and district", saved?.phone === "01712345678" && saved.district === "Dhaka", JSON.stringify(saved));
  check("  and emailed to BBF", saved?.emailedToBbf === true, JSON.stringify(saved));
  const m = await api("POST", "/api/volunteers", user.token, good({ name: `ZZ Volunteer Member ${RUN}`, email: "", interests: ["tech"], availability: "anytime" }));
  check("a logged-in member applies too (201)", m.status === 201, JSON.stringify(m.data));
  for (const [label, extra] of [
    ["no name", { name: "" }],
    ["a bad phone number", { phone: "12345" }],
    ["an unknown district", { district: "Atlantis" }],
    ["no interests", { interests: [] }],
    ["an unknown interest", { interests: ["hacking"] }],
    ["no availability", { availability: "" }],
    ["a too-short reason", { motivation: "help" }],
    ["an age under 14", { age: 10 }],
  ]) {
    const r = await api("POST", "/api/volunteers", null, good(extra));
    check(`${label} is refused (400)`, r.status === 400, `status ${r.status}`);
  }

  console.log("\n— Admins —");
  const nope = await api("GET", "/api/volunteers", user.token);
  check("a normal user can't see applications (403)", nope.status === 403, `status ${nope.status}`);
  const list = await api("GET", `/api/volunteers?q=${encodeURIComponent(RUN)}`, admin.token);
  check("admins see both applications", list.status === 200 && list.data?.volunteers?.length === 2 && list.data.newCount >= 2, JSON.stringify(list.data));
  const member = list.data?.volunteers?.find((v) => v.member);
  check("  members are marked as members", member?.name === `ZZ Volunteer Member ${RUN}`);
  const upd = await api("PATCH", `/api/volunteers/${g.data?.application?.id}`, admin.token, { status: "contacted" });
  check("an admin marks one as contacted", upd.status === 200 && upd.data?.volunteer?.status === "contacted", JSON.stringify(upd.data));
  const bad = await api("PATCH", `/api/volunteers/${g.data?.application?.id}`, admin.token, { status: "hired" });
  check("an unknown status is refused (400)", bad.status === 400, `status ${bad.status}`);
};

const cleanup = async () => {
  try {
    const [v, u] = await Promise.all([
      VolunteerApplication.deleteMany({ name: new RegExp(`^ZZ Volunteer .*${RUN}$`) }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ Volunteer / }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${v.deletedCount} applications`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Volunteer ... ${RUN}" data manually):`, err.message);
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
