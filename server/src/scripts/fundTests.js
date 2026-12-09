// server/src/scripts/fundTests.js
//
// Lifeline Fund: people report money they've sent for RoktoLagbe's welfare work, admins confirm
// it, and the public page shows the confirmed total and supporters (anonymous ones without a name).
//
// Needs the API running (npm run dev). Creates its own "ZZ Fund" users and gifts and removes them.
// Run: npm run test:fund

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import FundDonation from "../models/FundDonation.js";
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
  const user = await User.create({ name: `ZZ Fund ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status}`);
  return { id: String(user._id), token: r.data.token };
};



const tx = (s) => `ZZ${RUN}${s}`.replace(/[^A-Z0-9]/gi, "").slice(0, 30);

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();
  const user = await makeUser("User");
  const admin = await makeUser("Admin", "admin");
  const before = (await api("GET", "/api/fund/summary")).data;

  console.log("— Reporting a gift —");
  const g1 = await api("POST", "/api/fund/donations", user.token, { amount: 500, method: "bkash", transactionId: tx("A1"), purpose: "thalassemia", message: "For the children" });
  check("a member reports a bKash gift (201), pending", g1.status === 201 && g1.data?.donation?.status === "pending" && /^LF-/.test(g1.data.donation.reference), JSON.stringify(g1.data));
  const dup = await api("POST", "/api/fund/donations", user.token, { amount: 500, method: "bkash", transactionId: tx("A1").toLowerCase() });
  check("the same transaction ID can't be reported twice (409)", dup.status === 409, `status ${dup.status} ${dup.data?.message}`);
  const guest = await api("POST", "/api/fund/donations", null, { name: `ZZ Fund Guest ${RUN}`, phone: "+8801712345678", amount: 1000, method: "nagad", transactionId: tx("G1"), anonymous: true });
  check("a guest can report a gift with a name and phone (201)", guest.status === 201, JSON.stringify(guest.data));
  const guestNoContact = await api("POST", "/api/fund/donations", null, { name: "Someone", amount: 100, method: "nagad", transactionId: tx("G2") });
  check("a guest without phone or email is refused (400)", guestNoContact.status === 400, `status ${guestNoContact.status}`);
  for (const [label, b] of [
    ["an amount under 10 taka", { amount: 5, method: "bkash", transactionId: tx("B1") }],
    ["a fractional amount", { amount: 50.5, method: "bkash", transactionId: tx("B2") }],
    ["an unknown method", { amount: 50, method: "paypal", transactionId: tx("B3") }],
    ["a missing transaction ID", { amount: 50, method: "bkash" }],
    ["a transaction ID with symbols", { amount: 50, method: "bkash", transactionId: "<script>" }],
  ]) {
    const r = await api("POST", "/api/fund/donations", user.token, b);
    check(`${label} is refused (400)`, r.status === 400, `status ${r.status}`);
  }
  const mine = await api("GET", "/api/fund/mine", user.token);
  check("the member sees their gift as pending", mine.data?.donations?.length === 1 && mine.data.donations[0].status === "pending" && mine.data.confirmedTotal === 0, JSON.stringify(mine.data));
  const unchanged = (await api("GET", "/api/fund/summary")).data;
  check("pending gifts don't count publicly", unchanged.gifts === before.gifts, JSON.stringify(unchanged));
  check("the public summary shows no money amounts", !("raised" in unchanged) && !JSON.stringify(unchanged).includes("amount"), JSON.stringify(unchanged));

  console.log("\n— Admins confirm —");
  const nope = await api("GET", "/api/fund/admin/donations", user.token);
  check("a normal user can't see the admin list (403)", nope.status === 403, `status ${nope.status}`);
  const nope2 = await api("PATCH", `/api/fund/admin/donations/${g1.data?.donation?.id}`, user.token, { status: "confirmed" });
  check("a normal user can't confirm a gift (403)", nope2.status === 403, `status ${nope2.status}`);
  const list = await api("GET", `/api/fund/admin/donations?status=pending&q=${tx("A1")}`, admin.token);
  check("admins find the gift by transaction ID", list.data?.donations?.length === 1 && list.data.donations[0].message === "For the children" && list.data.pendingCount >= 2, JSON.stringify(list.data));
  const ok = await api("PATCH", `/api/fund/admin/donations/${g1.data?.donation?.id}`, admin.token, { status: "confirmed" });
  check("an admin confirms it", ok.status === 200 && ok.data?.donation?.status === "confirmed" && ok.data.donation.reviewedBy === `ZZ Fund Admin ${RUN}`, JSON.stringify(ok.data));
  const okG = await api("PATCH", `/api/fund/admin/donations/${guest.data?.donation?.id}`, admin.token, { status: "confirmed" });
  check("  and the guest's gift", okG.status === 200);
  const after = (await api("GET", "/api/fund/summary")).data;
  check("the public gift count goes up by both gifts", after.gifts - before.gifts === 2, JSON.stringify({ before: before.gifts, after: after.gifts }));
  check("  still without any money amounts", !("raised" in after) && !JSON.stringify(after).includes("amount") && !JSON.stringify(after).includes("1000"), JSON.stringify(after));
  check("  the anonymous guest's name is never shown", !JSON.stringify(after).includes("ZZ Fund Guest"), JSON.stringify(after));
  check("  the member is among the top supporters (name, no amount)", after.top.some((x) => x.name === `ZZ Fund User ${RUN}` && !("total" in x)), JSON.stringify(after.top));
  check("  the anonymous guest is not in the top supporters", !after.top.some((x) => /Guest/.test(x.name)), JSON.stringify(after.top));
  const adminTotals = (await api("GET", "/api/fund/admin/donations", admin.token)).data?.totals;
  check("admins see the money raised", adminTotals?.raised >= 1500, JSON.stringify(adminTotals));
  check("  the summary never shows phone numbers or transaction IDs", !JSON.stringify(after).includes("01712345678") && !JSON.stringify(after).includes(tx("A1")));
  const note = await Notification.findOne({ user: user.id, link: "/lifeline-fund" }).lean();
  check("the member gets a thank-you notification", /Thank you/.test(note?.title || "") && /500/.test(note.title), JSON.stringify(note));
  const mine2 = await api("GET", "/api/fund/mine", user.token);
  check("  and sees their confirmed total", mine2.data?.confirmedTotal === 500, JSON.stringify(mine2.data));

  const g3 = await api("POST", "/api/fund/donations", user.token, { amount: 200, method: "rocket", transactionId: tx("R1") });
  const rej = await api("PATCH", `/api/fund/admin/donations/${g3.data?.donation?.id}`, admin.token, { status: "rejected", adminNote: "No transaction with this ID" });
  check("an admin can reject a gift they can't find", rej.status === 200 && rej.data?.donation?.status === "rejected");
  const rejNote = await Notification.findOne({ user: user.id, title: /couldn't confirm/ }).lean();
  check("  the member is told why", rejNote?.message === "No transaction with this ID", JSON.stringify(rejNote));
  const bad = await api("PATCH", `/api/fund/admin/donations/${g3.data?.donation?.id}`, admin.token, { status: "paid" });
  check("an unknown status is refused (400)", bad.status === 400, `status ${bad.status}`);
};

const cleanup = async () => {
  try {
    const [f, n, u] = await Promise.all([
      FundDonation.deleteMany({ transactionId: new RegExp(`^ZZ${RUN}`, "i") }),
      Notification.deleteMany({ user: { $in: created.userIds } }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ Fund / }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${f.deletedCount} gifts, ${n.deletedCount} notifications`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Fund ... ${RUN}" data manually):`, err.message);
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
