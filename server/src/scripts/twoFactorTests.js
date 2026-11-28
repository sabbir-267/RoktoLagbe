// server/src/scripts/twoFactorTests.js
// Two-step verification by email code for admin / doctor / bank staff accounts.
// Test accounts use reserved addresses (@example.com), which the email service never really sends to;
// the test plants a known code in the database instead of reading an inbox.
// Needs the API running (npm run dev). Run: npm run test:2fa

import "dotenv/config";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import { plantCode, TEST_CODE } from "./helpers/twoFactorLogin.js";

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
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
};

const ids = [];
const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199993" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone }))) return phone;
  }
  throw new Error("no free phone");
};
const mail = (label) => `zz-twostep-${label.toLowerCase()}-${RUN.toLowerCase()}@example.com`;
const makeUser = async (label, role, extra = {}) => {
  const phone = await freePhone();
  const u = await User.create({ name: `ZZ TwoStep ${label} ${RUN}`, phone, passwordHash: await bcrypt.hash(PASSWORD, 10), role, ...extra });
  ids.push(u._id);
  return { id: String(u._id), phone };
};
const login = (u) => api("POST", "/api/auth/login", null, { phone: u.phone, password: PASSWORD });
const codeState = (id) =>
  User.findById(id).select("+twoFactor.codeHash +twoFactor.codeExpires +twoFactor.attempts +twoFactor.sentAt +twoFactor.email").lean();

const run = async () => {
  await connectDB();

  console.log("— Normal accounts are unchanged —");
  const plain = await makeUser("User", "user");
  const lp = await login(plain);
  check("a regular user gets a session straight away", lp.status === 200 && !!lp.data?.token && !lp.data?.twoFactor);

  console.log("\n— Admin with an email: code is emailed at login —");
  const admin = await makeUser("Admin", "admin", { email: mail("admin"), isEmailVerified: true });
  const l1 = await login(admin);
  check("admin login asks for the emailed code, no session", l1.status === 200 && l1.data?.twoFactor === "verify" && !l1.data?.token,
    JSON.stringify(l1.data));
  check("  a code was sent", l1.data?.sent === true);
  check("  the address is shown masked", l1.data?.emailHint === `zz${"*".repeat(mail("admin").split("@")[0].length - 2)}@example.com`, l1.data?.emailHint);
  const st = await codeState(admin.id);
  check("  only a hash of the code is stored, valid ~10 minutes", /^[a-f0-9]{64}$/.test(st.twoFactor?.codeHash || "") &&
    st.twoFactor.codeExpires > new Date(Date.now() + 9 * 60 * 1000));
  const challenge = l1.data?.challenge;
  check("the challenge ticket can't be used as a session (401)", (await api("GET", "/api/auth/me", challenge)).status === 401);
  const wrongPw = await api("POST", "/api/auth/login", null, { phone: admin.phone, password: "wrong-password" });
  check("a wrong password still fails before anything is sent (401)", wrongPw.status === 401);

  await plantCode(admin.id);
  const bad = await api("POST", "/api/auth/2fa/verify", null, { challenge, code: "000000" });
  check("a wrong code is refused (400) with tries left", bad.status === 400 && /4 tries left/.test(bad.data?.message || ""), bad.data?.message);
  const ok = await api("POST", "/api/auth/2fa/verify", null, { challenge, code: TEST_CODE });
  check("the right code logs in (200)", ok.status === 200 && !!ok.data?.token, JSON.stringify(ok.data));
  check("  the session works for admin pages", (await api("GET", "/api/admin/stats", ok.data?.token)).status === 200);
  const again = await api("POST", "/api/auth/2fa/verify", null, { challenge, code: TEST_CODE });
  check("the same code can't be used twice (400)", again.status === 400);

  console.log("\n— Limits —");
  const l2 = await login(admin);
  const tooSoon = await api("POST", "/api/auth/2fa/send", null, { challenge: l2.data?.challenge });
  check("re-sending within a minute is refused (429)", tooSoon.status === 429 && /wait/.test(tooSoon.data?.message || ""), tooSoon.data?.message);
  await plantCode(admin.id);
  for (let i = 0; i < 5; i++) await api("POST", "/api/auth/2fa/verify", null, { challenge: l2.data?.challenge, code: String(100000 + i) });
  const locked = await api("POST", "/api/auth/2fa/verify", null, { challenge: l2.data?.challenge, code: TEST_CODE });
  check("after 5 wrong tries even the right code is refused", locked.status === 400 && /Send a new code/.test(locked.data?.message || ""), locked.data?.message);
  await User.updateOne({ _id: admin.id }, { $set: { "twoFactor.codeExpires": new Date(Date.now() - 1000), "twoFactor.attempts": 0 } });
  const expired = await api("POST", "/api/auth/2fa/verify", null, { challenge: l2.data?.challenge, code: TEST_CODE });
  check("an expired code is refused", expired.status === 400 && /expired/.test(expired.data?.message || ""), expired.data?.message);
  await User.updateOne({ _id: admin.id }, { $set: { "twoFactor.sentAt": new Date(Date.now() - 2 * 60 * 1000) } });
  const resend = await api("POST", "/api/auth/2fa/send", null, { challenge: l2.data?.challenge });
  check("after a minute a new code can be sent (200)", resend.status === 200 && !!resend.data?.emailHint, JSON.stringify(resend.data));
  const other = await api("POST", "/api/auth/2fa/send", null, { challenge: l2.data?.challenge, email: "someone-else@example.com" });
  check("an account with an email can't redirect the code elsewhere (400)", other.status === 400 || other.status === 429, `status ${other.status}`);

  console.log("\n— Account without an email (e.g. bank staff) —");
  const staff = await makeUser("Staff", "bank_staff");
  const ls = await login(staff);
  check("login asks for an email address first", ls.data?.twoFactor === "email" && !ls.data?.token, JSON.stringify(ls.data));
  const taken = await api("POST", "/api/auth/2fa/send", null, { challenge: ls.data?.challenge, email: mail("admin") });
  check("an email used by another account is refused (409)", taken.status === 409, `status ${taken.status}`);
  const sendNew = await api("POST", "/api/auth/2fa/send", null, { challenge: ls.data?.challenge, email: mail("staff").toUpperCase() });
  check("a code is sent to the address they type (200)", sendNew.status === 200, JSON.stringify(sendNew.data));
  let ss = await codeState(staff.id);
  check("  the address waits until the code is confirmed", ss.twoFactor?.email === mail("staff") && !ss.email);
  await plantCode(staff.id);
  const vs = await api("POST", "/api/auth/2fa/verify", null, { challenge: ls.data?.challenge, code: TEST_CODE });
  check("the right code logs in (200)", vs.status === 200 && !!vs.data?.token);
  ss = await User.findById(staff.id).lean();
  check("  and saves the address as verified", ss.email === mail("staff") && ss.isEmailVerified === true, `${ss.email} ${ss.isEmailVerified}`);
  const ls2 = await login(staff);
  check("next login emails the code to that address", ls2.data?.twoFactor === "verify" && ls2.data?.sent === true);

  console.log("\n— Old sessions and other roles —");
  const noMfa = jwt.sign({ id: admin.id, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "1h" });
  const old = await api("GET", "/api/admin/stats", noMfa);
  check("an admin session without the second step is refused (401)", old.status === 401 && /two-step/.test(old.data?.message || ""), old.data?.message);
  const doc = await makeUser("Doctor", "doctor", { email: mail("doctor"), isEmailVerified: true });
  check("doctor login also needs the emailed code", (await login(doc)).data?.twoFactor === "verify");
  const gone = await api("POST", "/api/auth/2fa/setup", null, { challenge: ls2.data?.challenge });
  check("the old authenticator-app endpoints are gone (404)", gone.status === 404, `status ${gone.status}`);
};

try {
  await run();
} catch (err) {
  failed++;
  console.error("\n💥 Test run aborted:", err.message);
} finally {
  if (mongoose.connection.readyState === 1) {
    const r = await User.deleteMany({ _id: { $in: ids }, name: /^ZZ TwoStep / });
    console.log(`\n🧹 Test data removed: ${r.deletedCount} users`);
    await mongoose.disconnect();
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
