// server/src/scripts/rideTests.js
//
// Live checks for "Book a Ride" (docs/book-a-ride.md).
// Needs the API running (npm run dev in another terminal).
// Creates its own "ZZ Ride" users, donor profiles and requests directly in MongoDB,
// logs the users in through the API, and deletes everything it created at the end.
//
// Run:  npm run test:ride
// Optional env: BASE_URL

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import BloodRequest from "../models/BloodRequest.js";
import Notification from "../models/Notification.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();
const HOSPITAL = [90.3976, 23.7258]; // Dhaka Medical College Hospital [lng, lat]

let passed = 0;
let failed = 0;

const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${!ok && detail ? `\n     → ${detail}` : ""}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (method, path, token, body) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429) {
    throw new Error(`Rate limited (429) on ${method} ${path}. Restart the server to reset the in-memory limiter.`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON response */
  }
  return { status: res.status, data };
};

const created = { userIds: [], requestIds: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199998" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const makeUser = async (label, role = "user") => {
  const phone = await freePhone();
  const user = await User.create({
    name: `ZZ Ride ${label} ${RUN}`,
    phone,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    role,
  });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { id: String(user._id), phone, name: user.name, token: r.data.token };
};

const makeDonor = async (user, bloodGroup = "O+") => {
  const p = await DonorProfile.create({ user: user.id, bloodGroup, dateOfBirth: new Date("1998-05-10"), district: "Dhaka" });
  return String(p._id);
};

const makeRequest = async (requester, matched, { status = "open", location = true } = {}) => {
  const r = await BloodRequest.create({
    requester: requester.id,
    patientName: `ZZ Ride Patient ${RUN}`,
    bloodGroup: "O+",
    unitsNeeded: 1,
    hospital: "Dhaka Medical College Hospital",
    district: "Dhaka",
    contactPhone: requester.phone,
    neededBy: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
    status,
    ...(location ? { location: { type: "Point", coordinates: HOSPITAL } } : {}),
    matchedDonors: matched.map(([donor, response]) => ({ donor, matchScore: 50, response, notifiedAt: new Date() })),
  });
  created.requestIds.push(r._id);
  return String(r._id);
};

const dbRide = async (requestId, donorId) => {
  const r = await BloodRequest.findById(requestId).lean();
  return r?.matchedDonors.find((m) => String(m.donor) === donorId)?.ride;
};
const notes = (user, rid) => Notification.find({ user: user.id, relatedRequest: rid }).sort({ createdAt: -1 }).lean();
const inHours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) {
    throw new Error(`API is not reachable at ${BASE}. Start it with "npm run dev" first.`);
  }
  await connectDB();

  const requester = await makeUser("Requester");
  const donorA = await makeUser("Donor A");
  const donorB = await makeUser("Donor B");
  const pending = await makeUser("Pending");
  const outsider = await makeUser("Outsider");
  const admin = await makeUser("Admin", "admin");
  const dA = await makeDonor(donorA);
  const dB = await makeDonor(donorB);
  const dP = await makeDonor(pending);

  const rid = await makeRequest(requester, [[dA, "accepted"], [dB, "accepted"], [dP, "pending"]]);
  const closedId = await makeRequest(requester, [[dA, "accepted"]], { status: "fulfilled" });
  const R = `/api/requests/${rid}`;
  console.log(`\nSetup done (run ${RUN})\n`);

  // --- Listing ---
  const list = await api("GET", `${R}/rides`, requester.token);
  const ids = (list.data?.rides || []).map((x) => String(x.donorId)).sort();
  check("1    requester lists accepted donors only", list.status === 200 && JSON.stringify(ids) === JSON.stringify([dA, dB].sort()), JSON.stringify(list.data));
  check("1b   no rides yet, hospital included",
    list.data?.rides?.every((x) => x.ride === null && x.phone) && list.data?.hospital?.name && list.data?.hospital?.lat === HOSPITAL[1],
    JSON.stringify(list.data));
  check("2    outsider cannot list", (await api("GET", `${R}/rides`, outsider.token)).status === 403);
  check("2b   pending donor cannot list", (await api("GET", `${R}/rides`, pending.token)).status === 403);
  const own = await api("GET", `${R}/rides`, donorA.token);
  check("2c   donor sees only their own entry, without phone",
    own.status === 200 && own.data.rides.length === 1 && String(own.data.rides[0].donorId) === dA && !("phone" in own.data.rides[0] && own.data.rides[0].phone),
    JSON.stringify(own.data));
  check("2d   admin can list", (await api("GET", `${R}/rides`, admin.token)).data?.rides?.length === 2);
  check("2e   logged out → 401", (await api("GET", `${R}/rides`)).status === 401);

  // --- Validation and permissions ---
  const bad = async (token, path, body) => (await api("PUT", path, token, body)).status;
  check("3    invalid provider → 400", (await bad(requester.token, `${R}/rides/${dA}`, { provider: "bus" })) === 400);
  check("3b   invalid driver phone → 400", (await bad(requester.token, `${R}/rides/${dA}`, { provider: "uber", driverPhone: "call me" })) === 400);
  check("3c   pickup 10 days ahead → 400", (await bad(requester.token, `${R}/rides/${dA}`, { provider: "uber", pickupAt: inHours(240) })) === 400);
  check("3d   overlong note → 400", (await bad(requester.token, `${R}/rides/${dA}`, { provider: "uber", note: "x".repeat(301) })) === 400);
  check("3e   bad donor id → 400", (await bad(requester.token, `${R}/rides/xyz`, { provider: "uber" })) === 400);
  check("4    for a pending donor → 404", (await bad(requester.token, `${R}/rides/${dP}`, { provider: "uber" })) === 404);
  check("4b   for an unknown donor → 404", (await bad(requester.token, `${R}/rides/${new mongoose.Types.ObjectId()}`, { provider: "uber" })) === 404);
  check("5    outsider booking for donor A → 403", (await bad(outsider.token, `${R}/rides/${dA}`, { provider: "uber" })) === 403);
  check("5b   donor B booking for donor A → 403", (await bad(donorB.token, `${R}/rides/${dA}`, { provider: "uber" })) === 403);
  check("5c   'me' without accepting → 403", (await bad(pending.token, `${R}/rides/me`, { provider: "uber" })) === 403);
  check("5d   'me' without a donor profile → 403", (await bad(outsider.token, `${R}/rides/me`, { provider: "uber" })) === 403);

  // --- Requester books for donor A ---
  const pickupAt = inHours(1);
  const book = await api("PUT", `${R}/rides/${dA}`, requester.token, {
    provider: "uber", driverName: "  Karim  ", driverPhone: "01711-000000", vehicle: "Toyota Axio, Dhaka Metro Ga 12-3456",
    pickupAddress: "Mirpur 10", pickupAt, note: "Driver will call you",
  });
  const r1 = await dbRide(rid, dA);
  check("6    requester books a ride for donor A → 201", book.status === 201 && book.data?.ride?.status === "booked", JSON.stringify(book.data));
  check("6b   saved with trimmed details",
    r1?.bookedBy === "requester" && r1?.provider === "uber" && r1?.driverName === "Karim" && r1?.pickupAddress === "Mirpur 10" &&
      new Date(r1?.pickupAt).toISOString() === pickupAt, JSON.stringify(r1));
  const nA = await notes(donorA, rid);
  check("6c   donor A notified", nA.some((x) => x.title === "A ride is booked for you" && /Uber/.test(x.message) && /Karim/.test(x.message)), JSON.stringify(nA));
  const seenA = await api("GET", `${R}/rides`, donorA.token);
  check("6d   donor A sees the driver details", seenA.data?.rides?.[0]?.ride?.driverPhone === "01711-000000", JSON.stringify(seenA.data));

  await sleep(20);
  const upd = await api("PUT", `${R}/rides/${dA}`, requester.token, { provider: "uber", driverName: "Rahim" });
  const r2 = await dbRide(rid, dA);
  check("7    requester updates their booking → 200", upd.status === 200 && r2?.driverName === "Rahim" && !r2?.vehicle, JSON.stringify(r2));
  check("7b   bookedAt kept, updatedAt moved", +new Date(r2?.bookedAt) === +new Date(r1?.bookedAt) && r2?.updatedAt > r1?.updatedAt);
  check("7c   donor A told about the change", (await notes(donorA, rid)).some((x) => x.title === "Your ride was updated"));

  check("8    donor A cannot book over the requester's ride → 409", (await bad(donorA.token, `${R}/rides/me`, { provider: "pathao" })) === 409);

  // --- Donor B books their own ---
  const own2 = await api("PUT", `${R}/rides/me`, donorB.token, { provider: "pathao" });
  check("9    donor B books their own ride → 201", own2.status === 201 && (await dbRide(rid, dB))?.bookedBy === "donor", JSON.stringify(own2.data));
  check("9b   requester notified", (await notes(requester, rid)).some((x) => /booked a ride/.test(x.title) && /Pathao/.test(x.message)));
  check("9c   requester cannot replace it → 409", (await bad(requester.token, `${R}/rides/${dB}`, { provider: "uber" })) === 409);
  check("9d   requester cannot cancel it → 403", (await api("DELETE", `${R}/rides/${dB}`, requester.token)).status === 403);
  check("9e   donor B can update their own → 200", (await bad(donorB.token, `${R}/rides/me`, { provider: "pathao", vehicle: "Bike" })) === 200);

  // --- Donor A cancels the requester's booking, then books their own ---
  const cA = await api("DELETE", `${R}/rides/me`, donorA.token);
  const r3 = await dbRide(rid, dA);
  check("10   donor A cancels the requester's ride", cA.status === 200 && r3?.status === "cancelled" && r3?.cancelledBy === "donor" && r3?.driverName === "Rahim", JSON.stringify(r3));
  check("10b  requester told", (await notes(requester, rid)).some((x) => /cancelled the ride/.test(x.title)));
  check("10c  cancel again → 409", (await api("DELETE", `${R}/rides/me`, donorA.token)).status === 409);
  check("11   donor A now books their own → 201", (await bad(donorA.token, `${R}/rides/me`, { provider: "other" })) === 201);

  // --- Requester books for B after B cancels, then cancels it ---
  check("12   donor B cancels their own", (await api("DELETE", `${R}/rides/me`, donorB.token)).status === 200);
  check("12b  requester books for donor B → 201", (await bad(requester.token, `${R}/rides/${dB}`, { provider: "uber" })) === 201);
  const cR = await api("DELETE", `${R}/rides/${dB}`, requester.token);
  check("12c  requester cancels their booking", cR.status === 200 && cR.data?.ride?.cancelledBy === "requester");
  check("12d  donor B told", (await notes(donorB, rid)).some((x) => x.title === "Your ride was cancelled"));

  // --- Privacy and closed requests ---
  const pub = await api("GET", R, outsider.token);
  check("13   request details do not leak rides", pub.status === 200 && !/"ride"|driverName|driverPhone/.test(JSON.stringify(pub.data)));
  const C = `/api/requests/${closedId}`;
  check("14   closed request: requester booking → 409", (await bad(requester.token, `${C}/rides/${dA}`, { provider: "uber" })) === 409);
  check("14b  closed request: donor booking → 409", (await bad(donorA.token, `${C}/rides/me`, { provider: "uber" })) === 409);
  check("14c  closed request: list still works", (await api("GET", `${C}/rides`, requester.token)).status === 200);
};

const cleanup = async () => {
  try {
    const ids = created.userIds;
    const [n, rq, d, u] = await Promise.all([
      Notification.deleteMany({ $or: [{ user: { $in: ids } }, { relatedRequest: { $in: created.requestIds } }] }),
      BloodRequest.deleteMany({ _id: { $in: created.requestIds } }),
      DonorProfile.deleteMany({ user: { $in: ids } }),
      User.deleteMany({ _id: { $in: ids }, name: /^ZZ Ride / }),
    ]);
    console.log(
      `\n🧹 Test data removed: ${u.deletedCount} users, ${d.deletedCount} donor profiles, ` +
        `${rq.deletedCount} requests, ${n.deletedCount} notifications`
    );
  } catch (err) {
    console.error(`Cleanup failed (delete users named "ZZ Ride ... ${RUN}" and their data manually):`, err.message);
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
