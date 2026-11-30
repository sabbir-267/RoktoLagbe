// server/src/scripts/riderTests.js
//
// Volunteer riders and free rides for donors (docs/volunteer-riders.md):
//   - applying (validation, duplicates, re-apply after rejection), admin review + notifications
//   - availability (incl. availableUntil expiry), the available-riders list (privacy, distance,
//     radius/district, busy riders, self)
//   - ride requests: create rules, accept (contacts only after acceptance), decline, picked up,
//     complete, cancel from both sides, one active ride per rider (also concurrent accepts),
//     30-minute expiry, closed blood requests, suspension, permissions, riderStatus in /auth/me
//
// Needs the API running (npm run dev). Creates "ZZ Ride" users, donor profiles, blood requests,
// rider profiles and rides in MongoDB and removes them at the end. Run: npm run test:riders

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import BloodRequest from "../models/BloodRequest.js";
import Notification from "../models/Notification.js";
import RiderProfile from "../models/RiderProfile.js";
import RideRequest from "../models/RideRequest.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();
const DAY = 24 * 60 * 60 * 1000;
const HOSPITAL = { lat: 23.7257, lng: 90.3976 }; // Dhaka Medical College Hospital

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
const show = (r) => `status ${r.status} ${JSON.stringify(r.data)?.slice(0, 300)}`;

const created = { userIds: [], requestIds: [], profileIds: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199995" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const makeUser = async (label, extra = {}, { noPhone = false } = {}) => {
  const phone = noPhone ? undefined : await freePhone();
  const email = `zz-ride-${label.toLowerCase()}-${RUN.toLowerCase()}@example.com`;
  const user = await User.create({
    name: `ZZ Ride ${label} ${RUN}`,
    ...(phone ? { phone } : {}),
    email,
    isEmailVerified: true,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    role: "user",
    ...extra,
  });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { identifier: phone || email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { id: String(user._id), phone, name: user.name, token: r.data.token };
};

const makeDonor = async (label) => {
  const u = await makeUser(label);
  const p = await DonorProfile.create({ user: u.id, bloodGroup: "O+", dateOfBirth: new Date("1998-05-10"), district: "Dhaka" });
  created.profileIds.push(p._id);
  return { ...u, profileId: String(p._id) };
};

const makeRequest = async (requester, donors) => {
  const r = await BloodRequest.create({
    requester: requester.id,
    patientName: `ZZ Ride Patient ${RUN}`,
    bloodGroup: "O+",
    unitsNeeded: 2,
    hospital: "Dhaka Medical College Hospital",
    district: "Dhaka",
    location: { type: "Point", coordinates: [HOSPITAL.lng, HOSPITAL.lat] },
    contactPhone: requester.phone,
    neededBy: new Date(Date.now() + 2 * DAY),
    matchedDonors: donors.map(([d, response]) => ({ donor: d.profileId, matchScore: 50, response, notifiedAt: new Date() })),
  });
  created.requestIds.push(r._id);
  return String(r._id);
};

const notes = (u) => Notification.find({ user: u.id, type: "ride" }).sort({ createdAt: 1 }).lean();
const lastNote = async (u) => (await notes(u)).at(-1);
const rideDb = (id) => RideRequest.findById(id).lean();

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const admin = await makeUser("Admin", { role: "admin" });
  const requester = await makeUser("Requester");
  const stranger = await makeUser("Stranger");
  const noPhone = await makeUser("NoPhone", { googleId: `zz-ride-google-${RUN}` }, { noPhone: true });
  const donorA = await makeDonor("DonorA");
  const donorB = await makeDonor("DonorB"); // also becomes a rider (self-exclusion)
  const donorC = await makeDonor("DonorC"); // did not accept
  const rider1 = await makeUser("Rider1");
  const rider2 = await makeUser("Rider2");
  const rider3 = await makeUser("Rider3");
  const rider4 = await makeUser("Rider4");
  const rider5 = await makeUser("Rider5");
  const riderFar = await makeUser("RiderFar");
  const riderSmall = await makeUser("RiderSmall");
  const req1 = await makeRequest(requester, [[donorA, "accepted"], [donorB, "accepted"], [donorC, "pending"]]);

  // ---------------------------------------------------------------
  console.log("— Applying —");
  const np = await api("POST", "/api/riders/apply", noPhone.token, { vehicleType: "bicycle", district: "Dhaka" });
  check("applying without a phone number is refused (403)", np.status === 403, show(np));
  const v1 = await api("POST", "/api/riders/apply", rider1.token, { district: "Dhaka" });
  check("vehicle type is required (400)", v1.status === 400, show(v1));
  const v2 = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "motorbike", licenseNo: "DK123456", district: "Dhaka" });
  check("a motorbike needs a vehicle number (400)", v2.status === 400, show(v2));
  const v3 = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "motorbike", vehicleNumber: "DM-LA 12-3456", district: "Dhaka" });
  check("a motorbike needs a licence number (400)", v3.status === 400, show(v3));
  const v4 = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "bicycle", district: "Atlantis" });
  check("an unknown district is rejected (400)", v4.status === 400, show(v4));
  const v5 = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "bicycle", district: "Dhaka", latitude: 23.7 });
  check("latitude without longitude is rejected (400)", v5.status === 400, show(v5));
  const v6 = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "bicycle", district: "Dhaka", serviceRadiusKm: 80 });
  check("service radius above 50 km is rejected (400)", v6.status === 400, show(v6));

  const a1 = await api("POST", "/api/riders/apply", rider1.token, {
    vehicleType: "motorbike", vehicleNumber: "dm-la 12-3456", licenseNo: "DK0123456", district: "dhaka", area: "Lalbagh",
    latitude: 23.73, longitude: 90.40, serviceRadiusKm: 10, seats: 3,
  });
  check("rider 1 applies (201)", a1.status === 201, show(a1));
  const r1own = a1.data?.rider;
  check("  status pending, district canonical, plate upper-cased",
    r1own?.status === "pending" && r1own?.district === "Dhaka" && r1own?.vehicleNumber === "DM-LA 12-3456", JSON.stringify(r1own));
  check("  a motorbike has 1 seat", r1own?.seats === 1, `seats ${r1own?.seats}`);
  check("  own view includes licence and base location", r1own?.licenseNo === "DK0123456" && r1own?.location?.lat === 23.73, JSON.stringify(r1own));
  const dup = await api("POST", "/api/riders/apply", rider1.token, { vehicleType: "bicycle", district: "Dhaka" });
  check("applying twice is refused (409)", dup.status === 409, show(dup));
  const me1 = await api("GET", "/api/riders/me", rider1.token);
  check("GET /riders/me shows the application", me1.status === 200 && me1.data?.rider?.status === "pending", show(me1));
  const meS = await api("GET", "/api/riders/me", stranger.token);
  check("GET /riders/me is null for non-riders", meS.status === 200 && meS.data?.rider === null, show(meS));
  const am1 = await api("GET", "/api/auth/me", rider1.token);
  check("/auth/me riderStatus is pending", am1.data?.user?.riderStatus === "pending", JSON.stringify(am1.data?.user));
  const amS = await api("GET", "/api/auth/me", stranger.token);
  check("/auth/me riderStatus is null for non-riders", amS.data?.user && amS.data.user.riderStatus === null, JSON.stringify(amS.data?.user));
  const pp = await api("PATCH", "/api/riders/me", rider1.token, { area: "Azimpur" });
  check("a pending rider cannot edit the rider profile (403)", pp.status === 403, show(pp));
  const pav = await api("PUT", "/api/riders/me/availability", rider1.token, { isAvailable: true });
  check("a pending rider cannot go available (403)", pav.status === 403, show(pav));

  const applyOk = async (u, body, label) => {
    const r = await api("POST", "/api/riders/apply", u.token, body);
    if (r.status !== 201) throw new Error(`${label} apply failed: ${show(r)}`);
    return r.data.rider.id;
  };
  const rp2 = await applyOk(rider2, { vehicleType: "car", vehicleNumber: "DM-GA 11-2222", licenseNo: "DK777777", district: "Dhaka", latitude: 23.80, longitude: 90.41, serviceRadiusKm: 10, seats: 3 }, "rider2");
  const rp3 = await applyOk(rider3, { vehicleType: "rickshaw", district: "Dhaka", area: "Chawkbazar" }, "rider3");
  check("a rickshaw rider can apply without plate or licence", !!rp3);
  const rp4 = await applyOk(rider4, { vehicleType: "bicycle", district: "Dhaka" }, "rider4");
  const rp5 = await applyOk(rider5, { vehicleType: "bicycle", district: "Dhaka", latitude: 23.726, longitude: 90.398 }, "rider5");
  const rpFar = await applyOk(riderFar, { vehicleType: "cng", vehicleNumber: "CTG-TH 11-1111", licenseNo: "CT555555", district: "Chattogram", latitude: 22.35, longitude: 91.78, serviceRadiusKm: 50 }, "riderFar");
  const rpSmall = await applyOk(riderSmall, { vehicleType: "bicycle", district: "Dhaka", latitude: 23.80, longitude: 90.41, serviceRadiusKm: 5 }, "riderSmall");
  const rpB = await applyOk(donorB, { vehicleType: "bicycle", district: "Dhaka" }, "donorB");

  // ---------------------------------------------------------------
  console.log("\n— Admin review —");
  const na = await api("GET", "/api/admin/riders", stranger.token);
  check("non-admins cannot list riders (403)", na.status === 403, show(na));
  const al = await api("GET", `/api/admin/riders?status=pending&q=${encodeURIComponent(`ZZ Ride Rider1 ${RUN}`)}`, admin.token);
  const alRow = al.data?.riders?.find((x) => x.id === r1own?.id);
  check("admin lists pending applications with user details and licence",
    al.status === 200 && alRow?.user?.phone === rider1.phone && alRow?.licenseNo === "DK0123456" && typeof al.data.total === "number" && al.data.page === 1 && "pages" in al.data,
    show(al));
  const badStatus = await api("PATCH", `/api/admin/riders/${r1own.id}`, admin.token, { status: "pending" });
  check("review status must be approved/rejected/suspended (400)", badStatus.status === 400, show(badStatus));
  const nrev = await api("PATCH", `/api/admin/riders/${r1own.id}`, stranger.token, { status: "approved" });
  check("non-admins cannot review (403)", nrev.status === 403, show(nrev));

  const approve = async (id) => {
    const r = await api("PATCH", `/api/admin/riders/${id}`, admin.token, { status: "approved" });
    if (r.status !== 200) throw new Error(`approve failed: ${show(r)}`);
    return r;
  };
  const ap1 = await approve(r1own.id);
  check("admin approves rider 1", ap1.data?.rider?.status === "approved" && ap1.data.rider.user?.phone === rider1.phone, show(ap1));
  for (const id of [rp2, rp3, rp5, rpFar, rpSmall, rpB]) await approve(id);
  const n1 = await lastNote(rider1);
  check("  rider 1 is notified (type ride, link /rider-portal)", n1?.link === "/rider-portal" && /approved/.test(n1?.message), JSON.stringify(n1));
  const u1 = await User.findById(rider1.id).lean();
  check("  approving does not change User.role", u1.role === "user", u1.role);
  const am1b = await api("GET", "/api/auth/me", rider1.token);
  check("  /auth/me riderStatus is approved", am1b.data?.user?.riderStatus === "approved", JSON.stringify(am1b.data?.user));

  const rej = await api("PATCH", `/api/admin/riders/${rp4}`, admin.token, { status: "rejected", reviewNote: "Photo of licence unclear" });
  check("admin rejects rider 4 with a note", rej.status === 200 && rej.data?.rider?.status === "rejected", show(rej));
  const n4 = await lastNote(rider4);
  check("  rider 4 is notified with the note (link /riders/join)", n4?.link === "/riders/join" && /Photo of licence unclear/.test(n4?.message), JSON.stringify(n4));
  const re4 = await api("POST", "/api/riders/apply", rider4.token, { vehicleType: "bicycle", district: "Dhaka", area: "Mirpur" });
  check("a rejected rider can re-apply → pending again (201)", re4.status === 201 && re4.data?.rider?.status === "pending" && re4.data.rider.id === rp4 && re4.data.rider.reviewNote === "", show(re4));

  // ---------------------------------------------------------------
  console.log("\n— Availability and profile —");
  const av1 = await api("PUT", "/api/riders/me/availability", rider1.token, { isAvailable: true });
  check("rider 1 goes available", av1.status === 200 && av1.data?.rider?.isAvailable === true && av1.data.rider.availableUntil === null, show(av1));
  const avPast = await api("PUT", "/api/riders/me/availability", rider2.token, { isAvailable: true, availableUntil: new Date(Date.now() - 60000).toISOString() });
  check("availableUntil in the past is rejected (400)", avPast.status === 400, show(avPast));
  const avFar = await api("PUT", "/api/riders/me/availability", rider2.token, { isAvailable: true, availableUntil: new Date(Date.now() + 26 * 3600000).toISOString() });
  check("availableUntil more than 24 h ahead is rejected (400)", avFar.status === 400, show(avFar));
  const av2 = await api("PUT", "/api/riders/me/availability", rider2.token, { isAvailable: true, availableUntil: new Date(Date.now() + 2 * 3600000).toISOString() });
  check("rider 2 goes available for 2 hours", av2.status === 200 && av2.data?.rider?.isAvailable && !!av2.data.rider.availableUntil, show(av2));
  for (const u of [rider3, rider5, riderFar, riderSmall, donorB]) {
    const r = await api("PUT", "/api/riders/me/availability", u.token, { isAvailable: true, availableUntil: new Date(Date.now() + 3600000).toISOString() });
    if (r.status !== 200) throw new Error(`availability failed: ${show(r)}`);
  }
  await RiderProfile.updateOne({ _id: rp5 }, { $set: { availableUntil: new Date(Date.now() - 60000) } });
  const me5 = await api("GET", "/api/riders/me", rider5.token);
  check("past availableUntil → treated as unavailable", me5.data?.rider?.isAvailable === false && me5.data.rider.availableUntil === null, show(me5));
  const db5 = await RiderProfile.findById(rp5).lean();
  check("  and the switch is turned off in the database", db5.isAvailable === false && !db5.availableUntil, JSON.stringify(db5));
  const up3 = await api("PATCH", "/api/riders/me", rider3.token, { area: "Lalbagh", seats: 2, serviceRadiusKm: 8 });
  check("an approved rider edits their profile", up3.status === 200 && up3.data?.rider?.area === "Lalbagh" && up3.data.rider.seats === 2 && up3.data.rider.serviceRadiusKm === 8, show(up3));
  const upPlate = await api("PATCH", "/api/riders/me", rider1.token, { vehicleNumber: "" });
  check("a motorbike's plate cannot be cleared (400)", upPlate.status === 400, show(upPlate));
  const upNothing = await api("PATCH", "/api/riders/me", rider1.token, {});
  check("an empty update is rejected (400)", upNothing.status === 400, show(upNothing));
  const upLoc = await api("PATCH", "/api/riders/me", riderSmall.token, { clearLocation: true });
  const upLoc2 = await api("PATCH", "/api/riders/me", riderSmall.token, { latitude: 23.80, longitude: 90.41 });
  check("location can be cleared and set again", upLoc.data?.rider?.location === null && upLoc2.data?.rider?.location?.lat === 23.8, `${show(upLoc)} ${show(upLoc2)}`);

  // ---------------------------------------------------------------
  console.log("\n— Available riders —");
  const ours = { [r1own.id]: "rider1", [rp2]: "rider2", [rp3]: "rider3", [rp4]: "rider4", [rp5]: "rider5", [rpFar]: "far", [rpSmall]: "small", [rpB]: "donorB" };
  const listFor = async (u, qs = "") => {
    const r = await api("GET", `/api/riders/available?requestId=${req1}${qs}`, u.token);
    return { r, names: (r.data?.riders || []).map((c) => ours[String(c.riderId)]).filter(Boolean) };
  };
  const ls = await api("GET", `/api/riders/available?requestId=${req1}`, stranger.token);
  check("a non-donor cannot list riders (403)", ls.status === 403, show(ls));
  const lc = await api("GET", `/api/riders/available?requestId=${req1}`, donorC.token);
  check("a donor who did not accept cannot list riders (403)", lc.status === 403, show(lc));
  const lr = await api("GET", `/api/riders/available?requestId=${req1}`, requester.token);
  check("the requester cannot list riders (403)", lr.status === 403, show(lr));
  const lbad = await api("GET", `/api/riders/available?requestId=${req1}&lat=23.7`, donorA.token);
  check("lat without lng is rejected (400)", lbad.status === 400, show(lbad));

  const { r: la, names } = await listFor(donorA, `&lat=${HOSPITAL.lat}&lng=${HOSPITAL.lng}`);
  check("accepted donor gets the list (200) with the hospital", la.status === 200 && la.data?.hospital?.name === "Dhaka Medical College Hospital" && la.data.hospital.lat === HOSPITAL.lat, show(la));
  check("  includes nearby riders 1, 2, 3 and donor B's rider profile",
    ["rider1", "rider2", "rider3", "donorB"].every((n) => names.includes(n)), names.join(","));
  check("  excludes the expired, pending, far-away and small-radius riders",
    !["rider5", "rider4", "far", "small"].some((n) => names.includes(n)), names.join(","));
  const i1 = names.indexOf("rider1"), i2 = names.indexOf("rider2"), i3 = names.indexOf("rider3");
  check("  sorted by distance, unknown distance last", i1 < i2 && i2 < i3, names.join(","));
  const card1 = la.data?.riders?.find((c) => String(c.riderId) === r1own.id);
  const card3 = la.data?.riders?.find((c) => String(c.riderId) === rp3);
  const CARD_KEYS = ["riderId", "vehicleType", "seats", "area", "district", "distanceKm", "completedRides", "firstNameInitial"].sort();
  check("  a RiderCard has exactly the public fields", card1 && JSON.stringify(Object.keys(card1).sort()) === JSON.stringify(CARD_KEYS), JSON.stringify(card1));
  check("  card values: motorbike, ~0.5 km, initial Z.",
    card1?.vehicleType === "motorbike" && card1.distanceKm > 0 && card1.distanceKm < 1.5 && card1.firstNameInitial === "Z." && card3?.distanceKm === null,
    JSON.stringify([card1, card3]));
  const raw = JSON.stringify(la.data);
  check("  no rider phone, plate, licence or name leaks",
    ![rider1.phone, rider2.phone, "DM-LA 12-3456", "DK0123456", "DM-GA 11-2222", rider1.name, "23.73"].some((s) => raw.includes(s)), raw.slice(0, 400));
  const { names: namesB } = await listFor(donorB, `&lat=${HOSPITAL.lat}&lng=${HOSPITAL.lng}`);
  check("  a donor never sees their own rider profile", namesB.includes("rider1") && !namesB.includes("donorB"), namesB.join(","));
  const { r: laNoPos, names: namesNoPos } = await listFor(donorA);
  check("  without a position, distance comes from the hospital pin", laNoPos.status === 200 && namesNoPos.indexOf("rider1") >= 0 && namesNoPos.indexOf("rider1") < namesNoPos.indexOf("rider2"), namesNoPos.join(","));
  const { names: namesFar } = await listFor(donorA, "&lat=22.36&lng=91.79");
  check("  radius filter uses the donor's position (Chattogram position → CNG rider in range)", namesFar.includes("far") && !namesFar.includes("rider1"), namesFar.join(","));

  // ---------------------------------------------------------------
  console.log("\n— Creating a ride request —");
  const pickup = { address: "Azimpur Road, Dhaka", lat: 23.728, lng: 90.385 };
  const body1 = { requestId: req1, riderId: r1own.id, pickup, note: "Near the mosque" };
  const cs = await api("POST", "/api/rides", stranger.token, body1);
  check("a non-donor cannot request a ride (403)", cs.status === 403, show(cs));
  const cc = await api("POST", "/api/rides", donorC.token, body1);
  check("a donor who did not accept cannot request a ride (403)", cc.status === 403, show(cc));
  const cSelf = await api("POST", "/api/rides", donorB.token, { ...body1, riderId: rpB });
  check("a donor cannot request a ride from themself (400)", cSelf.status === 400, show(cSelf));
  const cUnav = await api("POST", "/api/rides", donorA.token, { ...body1, riderId: rp5 });
  check("an unavailable rider cannot be requested (409)", cUnav.status === 409, show(cUnav));
  const cPend = await api("POST", "/api/rides", donorA.token, { ...body1, riderId: rp4 });
  check("a rider who is not approved cannot be requested (404)", cPend.status === 404, show(cPend));
  const cNoAddr = await api("POST", "/api/rides", donorA.token, { ...body1, pickup: { lat: 23.7, lng: 90.4 } });
  check("pickup address is required (400)", cNoAddr.status === 400, show(cNoAddr));
  const cLate = await api("POST", "/api/rides", donorA.token, { ...body1, pickupAt: new Date(Date.now() + 3 * DAY).toISOString() });
  check("pickup more than 2 days ahead is rejected (400)", cLate.status === 400, show(cLate));

  const c1 = await api("POST", "/api/rides", donorA.token, { ...body1, pickupAt: new Date(Date.now() + 3600000).toISOString() });
  check("donor A requests a ride from rider 1 (201)", c1.status === 201, show(c1));
  const ride1 = c1.data?.ride;
  check("  pending, with expiresAt ~30 min after creation",
    ride1?.status === "pending" && Math.abs(new Date(ride1.expiresAt) - new Date(ride1.createdAt) - 30 * 60000) < 1000, JSON.stringify(ride1));
  check("  hospital and blood request in the view", ride1?.hospital?.name === "Dhaka Medical College Hospital" && String(ride1.bloodRequestId) === req1, JSON.stringify(ride1?.hospital));
  check("  rider shown only as a card (no name/phone/plate)",
    ride1?.rider && !("phone" in ride1.rider) && !("name" in ride1.rider) && !("vehicleNumber" in ride1.rider) && ride1.rider.firstNameInitial === "Z.", JSON.stringify(ride1?.rider));
  check("  donor shown as name + blood group (no phone yet)", ride1?.donor?.name === donorA.name && ride1.donor.bloodGroup === "O+" && !("phone" in ride1.donor), JSON.stringify(ride1?.donor));
  check("  response does not contain rider 1's phone", !JSON.stringify(c1.data).includes(rider1.phone));
  const cDup = await api("POST", "/api/rides", donorA.token, { ...body1, riderId: rp2 });
  check("a second open ride for the same blood request is refused (409)", cDup.status === 409, show(cDup));
  const nR1 = await lastNote(rider1);
  check("rider 1 is notified: first name, blood group, hospital (link /rider-portal)",
    nR1?.link === "/rider-portal" && /New ride request from ZZ \(O\+\) to Dhaka Medical College Hospital/.test(nR1?.message), JSON.stringify(nR1));
  check("  the notification does not reveal the donor's phone", !JSON.stringify(nR1).includes(donorA.phone));
  const inc = await api("GET", "/api/rides/rider", rider1.token);
  const incRide = inc.data?.incoming?.find((x) => x.id === ride1?.id);
  check("rider 1 sees it under incoming", inc.status === 200 && !!incRide && Array.isArray(inc.data.active) && Array.isArray(inc.data.history), show(inc));
  check("  with donor name + blood group but no phone", incRide?.donor?.name === donorA.name && !("phone" in (incRide?.donor || {})) && !JSON.stringify(inc.data).includes(donorA.phone), JSON.stringify(incRide?.donor));
  check("  and the pickup + distance from the rider's base", incRide?.pickup?.address === pickup.address && incRide?.distanceKm > 0, JSON.stringify(incRide?.pickup));
  const nonRider = await api("GET", "/api/rides/rider", stranger.token);
  check("non-riders cannot open the rider queue (403)", nonRider.status === 403, show(nonRider));

  console.log("\n— Permissions —");
  const gS = await api("GET", `/api/rides/${ride1.id}`, stranger.token);
  check("a stranger cannot see the ride (404)", gS.status === 404, show(gS));
  const gB = await api("GET", `/api/rides/${ride1.id}`, donorB.token);
  check("another donor cannot see the ride (404)", gB.status === 404, show(gB));
  const gAd = await api("GET", `/api/rides/${ride1.id}`, admin.token);
  check("an admin can see the ride", gAd.status === 200 && gAd.data?.ride?.id === ride1.id, show(gAd));
  const acc2 = await api("POST", `/api/rides/${ride1.id}/accept`, rider2.token);
  check("another rider cannot accept it (404)", acc2.status === 404, show(acc2));
  const accD = await api("POST", `/api/rides/${ride1.id}/accept`, donorA.token);
  check("the donor cannot accept it (403)", accD.status === 403, show(accD));
  const pkEarly = await api("POST", `/api/rides/${ride1.id}/picked-up`, rider1.token);
  check("picked up before accepting is refused (409)", pkEarly.status === 409, show(pkEarly));

  // ---------------------------------------------------------------
  console.log("\n— Accept, pick up, complete —");
  const acc = await api("POST", `/api/rides/${ride1.id}/accept`, rider1.token);
  check("rider 1 accepts (200)", acc.status === 200 && acc.data?.ride?.status === "accepted" && !!acc.data.ride.acceptedAt, show(acc));
  check("  the rider now sees the donor's phone", acc.data?.ride?.donor?.phone === donorA.phone, JSON.stringify(acc.data?.ride?.donor));
  check("  expiresAt is null once accepted", acc.data?.ride?.expiresAt === null);
  const gA = await api("GET", `/api/rides/${ride1.id}`, donorA.token);
  const rc = gA.data?.ride?.rider;
  check("  the donor now sees the rider's contact",
    rc?.name === rider1.name && rc?.phone === rider1.phone && rc?.vehicleNumber === "DM-LA 12-3456" && rc?.vehicleType === "motorbike" && "avatar" in rc && !("licenseNo" in rc),
    JSON.stringify(rc));
  const nA = await lastNote(donorA);
  check("  donor A is notified (link /requests/<id>) with the rider's name",
    nA?.link === `/requests/${req1}` && nA?.message.includes(rider1.name) && /accepted/.test(nA?.message), JSON.stringify(nA));
  const accAgain = await api("POST", `/api/rides/${ride1.id}/accept`, rider1.token);
  check("accepting twice is refused (409)", accAgain.status === 409, show(accAgain));
  const me1b = await api("GET", "/api/riders/me", rider1.token);
  check("rider profile shows hasActiveRide", me1b.data?.rider?.hasActiveRide === true, show(me1b));
  const { names: busyNames } = await listFor(donorB, `&lat=${HOSPITAL.lat}&lng=${HOSPITAL.lng}`);
  check("a busy rider is not listed", !busyNames.includes("rider1") && busyNames.includes("rider2"), busyNames.join(","));
  const cBusy = await api("POST", "/api/rides", donorB.token, { ...body1, riderId: r1own.id });
  check("a busy rider cannot be requested (409)", cBusy.status === 409, show(cBusy));
  const act = await api("GET", "/api/rides/rider", rider1.token);
  check("rider 1's queue shows it as active", act.data?.active?.some((x) => x.id === ride1.id) && !act.data.incoming.some((x) => x.id === ride1.id), show(act));

  const pkD = await api("POST", `/api/rides/${ride1.id}/picked-up`, donorA.token);
  check("the donor cannot mark picked up (403)", pkD.status === 403, show(pkD));
  const pk = await api("POST", `/api/rides/${ride1.id}/picked-up`, rider1.token);
  check("rider 1 marks picked up", pk.status === 200 && pk.data?.ride?.status === "picked_up" && !!pk.data.ride.pickedUpAt, show(pk));
  const cp = await api("POST", `/api/rides/${ride1.id}/complete`, rider1.token);
  check("rider 1 completes the ride", cp.status === 200 && cp.data?.ride?.status === "completed" && !!cp.data.ride.completedAt, show(cp));
  const me1c = await api("GET", "/api/riders/me", rider1.token);
  check("  completedRides is 1 and the rider is free again", me1c.data?.rider?.completedRides === 1 && me1c.data.rider.hasActiveRide === false, show(me1c));
  const nA2 = await lastNote(donorA);
  check("  donor A gets a thank-you", /Ride completed/.test(nA2?.title) && nA2?.link === `/requests/${req1}`, JSON.stringify(nA2));
  const cp2 = await api("POST", `/api/rides/${ride1.id}/complete`, rider1.token);
  check("completing twice is refused (409)", cp2.status === 409, show(cp2));
  const cancelDone = await api("POST", `/api/rides/${ride1.id}/cancel`, donorA.token, {});
  check("a completed ride cannot be cancelled (409)", cancelDone.status === 409, show(cancelDone));
  const hist = await api("GET", "/api/rides/rider", rider1.token);
  check("the completed ride is in the rider's history", hist.data?.history?.some((x) => x.id === ride1.id && x.status === "completed"), show(hist));

  // ---------------------------------------------------------------
  console.log("\n— Decline and cancel —");
  const d1 = await api("POST", "/api/rides", donorB.token, { requestId: req1, riderId: rp2, pickup: { address: "Lalbagh Fort" } });
  check("donor B requests rider 2 (address only)", d1.status === 201 && d1.data?.ride?.pickup?.lat === null, show(d1));
  const dec = await api("POST", `/api/rides/${d1.data?.ride?.id}/decline`, rider2.token);
  check("rider 2 declines", dec.status === 200 && dec.data?.ride?.status === "declined", show(dec));
  const nB = await lastNote(donorB);
  check("  donor B is told to choose another rider", /declined/.test(nB?.message) && /another rider/.test(nB?.message) && !nB.message.includes(rider2.phone), JSON.stringify(nB));
  const decAgain = await api("POST", `/api/rides/${d1.data?.ride?.id}/decline`, rider2.token);
  check("declining twice is refused (409)", decAgain.status === 409, show(decAgain));
  const gDec = await api("GET", `/api/rides/${d1.data?.ride?.id}`, donorB.token);
  check("  a declined ride still hides the rider's contact", !("phone" in (gDec.data?.ride?.rider || {})), JSON.stringify(gDec.data?.ride?.rider));

  const d2 = await api("POST", "/api/rides", donorB.token, { requestId: req1, riderId: rp3, pickup: { address: "Lalbagh Fort" } });
  check("after a decline the donor can ask another rider", d2.status === 201, show(d2));
  const can1 = await api("POST", `/api/rides/${d2.data?.ride?.id}/cancel`, donorB.token, { reason: "Got a lift from family" });
  check("donor B cancels a pending ride", can1.status === 200 && can1.data?.ride?.status === "cancelled" && can1.data.ride.cancelledBy === "donor" && can1.data.ride.cancelReason === "Got a lift from family", show(can1));
  const n3 = await lastNote(rider3);
  check("  rider 3 is notified that the donor cancelled", /cancelled the ride request/.test(n3?.message) && n3?.link === "/rider-portal", JSON.stringify(n3));
  const canS = await api("POST", `/api/rides/${d2.data?.ride?.id}/cancel`, stranger.token, {});
  check("a stranger cannot cancel (404)", canS.status === 404, show(canS));

  const d3 = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: rp3, pickup: { address: "Azimpur" } });
  await api("POST", `/api/rides/${d3.data?.ride?.id}/accept`, rider3.token);
  const can2 = await api("POST", `/api/rides/${d3.data?.ride?.id}/cancel`, rider3.token, { reason: "Flat tyre" });
  check("rider 3 cancels an accepted ride", can2.status === 200 && can2.data?.ride?.status === "cancelled" && can2.data.ride.cancelledBy === "rider", show(can2));
  const nA3 = await lastNote(donorA);
  check("  donor A is notified that the rider cancelled", /cancelled/.test(nA3?.message) && /another rider/.test(nA3?.message), JSON.stringify(nA3));
  const gCan = await api("GET", `/api/rides/${d3.data?.ride?.id}`, donorA.token);
  check("  after cancellation the contacts are hidden again", !("phone" in (gCan.data?.ride?.rider || {})) && !("phone" in (gCan.data?.ride?.donor || {})), JSON.stringify(gCan.data?.ride));
  const p3 = await RiderProfile.findById(rp3).lean();
  check("  the rider's active-ride lock is released", p3.activeRide === null, String(p3.activeRide));

  // ---------------------------------------------------------------
  console.log("\n— One active ride per rider (concurrent accepts) —");
  const e1 = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: rp2, pickup: { address: "Azimpur" } });
  const e2 = await api("POST", "/api/rides", donorB.token, { requestId: req1, riderId: rp2, pickup: { address: "Lalbagh" } });
  check("a rider can have several pending requests", e1.status === 201 && e2.status === 201, `${show(e1)} ${show(e2)}`);
  const [x1, x2] = await Promise.all([
    api("POST", `/api/rides/${e1.data.ride.id}/accept`, rider2.token),
    api("POST", `/api/rides/${e2.data.ride.id}/accept`, rider2.token),
  ]);
  const okCount = [x1, x2].filter((x) => x.status === 200).length;
  check("two concurrent accepts → exactly one succeeds, the other 409", okCount === 1 && [x1, x2].some((x) => x.status === 409), `${x1.status} ${x2.status}`);
  const activeCount = await RideRequest.countDocuments({ rider: rider2.id, status: { $in: ["accepted", "picked_up"] } });
  check("  only one active ride in the database", activeCount === 1, `active ${activeCount}`);
  const [won, lost] = x1.status === 200 ? [e1, e2] : [e2, e1];
  const lostDonor = x1.status === 200 ? donorB : donorA;
  const wonDonor = x1.status === 200 ? donorA : donorB;
  const again = await api("POST", `/api/rides/${lost.data.ride.id}/accept`, rider2.token);
  check("a second accept while one is active is refused (409)", again.status === 409, show(again));
  const lostView = await api("GET", `/api/rides/${lost.data.ride.id}`, lostDonor.token);
  check("  the other request is still pending, contact hidden", lostView.data?.ride?.status === "pending" && !("phone" in lostView.data.ride.rider), show(lostView));
  await api("POST", `/api/rides/${lost.data.ride.id}/cancel`, lostDonor.token, {});
  const finish = await api("POST", `/api/rides/${won.data.ride.id}/complete`, rider2.token);
  check("an accepted ride can be completed directly", finish.status === 200 && finish.data?.ride?.status === "completed", show(finish));

  // Concurrent double-accept of the same ride
  const s1 = await api("POST", "/api/rides", wonDonor.token, { requestId: req1, riderId: rp2, pickup: { address: "Azimpur" } });
  const [y1, y2] = await Promise.all([
    api("POST", `/api/rides/${s1.data.ride.id}/accept`, rider2.token),
    api("POST", `/api/rides/${s1.data.ride.id}/accept`, rider2.token),
  ]);
  check("the same ride accepted twice at once → one 200, one 409", [y1, y2].filter((y) => y.status === 200).length === 1 && [y1, y2].some((y) => y.status === 409), `${y1.status} ${y2.status}`);
  await api("POST", `/api/rides/${s1.data.ride.id}/cancel`, wonDonor.token, {});
  const p2 = await RiderProfile.findById(rp2).lean();
  check("  the lock is released after the donor cancels", p2.activeRide === null, String(p2.activeRide));

  // ---------------------------------------------------------------
  console.log("\n— 30-minute expiry —");
  const ex = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: r1own.id, pickup: { address: "Azimpur" } });
  check("a new ride request (201)", ex.status === 201, show(ex));
  await RideRequest.collection.updateOne({ _id: new mongoose.Types.ObjectId(ex.data.ride.id) }, { $set: { createdAt: new Date(Date.now() - 31 * 60000) } });
  const exAcc = await api("POST", `/api/rides/${ex.data.ride.id}/accept`, rider1.token);
  check("accepting after 30 minutes is refused (409)", exAcc.status === 409, show(exAcc));
  const exMine = await api("GET", `/api/rides/mine?requestId=${req1}`, donorA.token);
  const exRow = exMine.data?.rides?.find((x) => x.id === ex.data.ride.id);
  check("  the donor sees it as expired", exRow?.status === "expired" && exRow.expiresAt === null, JSON.stringify(exRow));
  const minesDates = (exMine.data?.rides || []).map((x) => new Date(x.createdAt).getTime());
  check("  /rides/mine is newest first", minesDates.length > 1 && minesDates.every((t, i) => i === 0 || minesDates[i - 1] >= t), show(exMine));
  const exDb = await rideDb(ex.data.ride.id);
  check("  the lock was not taken", (await RiderProfile.findById(r1own.id).lean()).activeRide === null && !exDb.openKey);
  const ex2 = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: r1own.id, pickup: { address: "Azimpur" } });
  await RideRequest.collection.updateOne({ _id: new mongoose.Types.ObjectId(ex2.data.ride.id) }, { $set: { createdAt: new Date(Date.now() - 31 * 60000) } });
  const ex3 = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: r1own.id, pickup: { address: "Azimpur" } });
  check("an expired request no longer blocks a new one (201)", ex3.status === 201, show(ex3));
  check("  and was marked expired", (await rideDb(ex2.data.ride.id)).status === "expired");

  // ---------------------------------------------------------------
  console.log("\n— Closing the blood request —");
  const req2 = await makeRequest(requester, [[donorA, "accepted"], [donorB, "accepted"]]);
  const k1 = await api("POST", "/api/rides", donorB.token, { requestId: req2, riderId: rp3, pickup: { address: "Azimpur" } });
  const k1acc = await api("POST", `/api/rides/${k1.data?.ride?.id}/accept`, rider3.token);
  check("setup: an accepted ride on request 2", k1acc.status === 200, show(k1acc));
  const k2 = await api("POST", "/api/rides", donorA.token, { requestId: req2, riderId: rp2, pickup: { address: "Azimpur" } });
  check("setup: a pending ride on request 2", k2.status === 201, show(k2));
  const close = await api("PATCH", `/api/requests/${req2}/status`, requester.token, { status: "cancelled" });
  check("the requester cancels request 2", close.status === 200, show(close));
  const k1db = await rideDb(k1.data.ride.id);
  const k2db = await rideDb(k2.data.ride.id);
  check("  both rides are cancelled with the reason, cancelledBy null",
    [k1db, k2db].every((k) => k.status === "cancelled" && k.cancelReason === "The blood request was closed" && k.cancelledBy === null),
    JSON.stringify([k1db.status, k1db.cancelledBy, k2db.status, k2db.cancelReason]));
  check("  rider 3's lock is released", (await RiderProfile.findById(rp3).lean()).activeRide === null);
  const nk = await lastNote(rider3);
  check("  rider 3 is told", /closed/.test(nk?.message), JSON.stringify(nk));
  const lClosed = await api("GET", `/api/riders/available?requestId=${req2}`, donorA.token);
  check("riders cannot be listed for a closed request (409)", lClosed.status === 409, show(lClosed));
  const cClosed = await api("POST", "/api/rides", donorA.token, { requestId: req2, riderId: rp2, pickup: { address: "Azimpur" } });
  check("a ride cannot be requested for a closed request (409)", cClosed.status === 409, show(cClosed));

  const req3 = await makeRequest(requester, [[donorB, "accepted"]]);
  const k3 = await api("POST", "/api/rides", donorB.token, { requestId: req3, riderId: rp3, pickup: { address: "Azimpur" } });
  await BloodRequest.updateOne({ _id: req3 }, { $set: { status: "expired" } }); // as the expiry sweep does
  const k3v = await api("GET", `/api/rides/${k3.data?.ride?.id}`, rider3.token);
  check("a ride of an expired request reads as cancelled (lazy)", k3v.data?.ride?.status === "cancelled" && k3v.data.ride.cancelReason === "The blood request was closed", show(k3v));

  // ---------------------------------------------------------------
  console.log("\n— Suspending a rider —");
  await api("POST", `/api/rides/${ex3.data.ride.id}/cancel`, donorA.token, {}); // donor A's open ride on request 1
  const sp2 = await api("POST", "/api/rides", donorA.token, { requestId: req1, riderId: rp2, pickup: { address: "Azimpur" } });
  check("setup: donor A has a pending ride with rider 2", sp2.status === 201, show(sp2));
  const acc5 = await api("POST", `/api/rides/${sp2.data.ride.id}/accept`, rider2.token);
  check("setup: rider 2 accepts it", acc5.status === 200, show(acc5));
  const sus = await api("PATCH", `/api/admin/riders/${rp2}`, admin.token, { status: "suspended", reviewNote: "Complaint received" });
  check("admin suspends rider 2", sus.status === 200 && sus.data?.rider?.status === "suspended" && sus.data.rider.isAvailable === false, show(sus));
  const spDb = await rideDb(sp2.data.ride.id);
  check("  their active ride is cancelled", spDb.status === "cancelled" && spDb.cancelledBy === null, JSON.stringify(spDb.status));
  const nSus = await lastNote(donorA);
  check("  donor A is told to choose another rider", /another rider/.test(nSus?.message), JSON.stringify(nSus));
  const nR2 = await lastNote(rider2);
  check("  rider 2 is notified of the suspension (link /riders/join)", /suspended/.test(nR2?.message) && nR2?.link === "/riders/join", JSON.stringify(nR2));
  const am2 = await api("GET", "/api/auth/me", rider2.token);
  check("  /auth/me riderStatus is suspended", am2.data?.user?.riderStatus === "suspended", JSON.stringify(am2.data?.user));
  const q2 = await api("GET", "/api/rides/rider", rider2.token);
  check("  a suspended rider cannot open the rider queue (403)", q2.status === 403, show(q2));
  const av2b = await api("PUT", "/api/riders/me/availability", rider2.token, { isAvailable: true });
  check("  nor go available (403)", av2b.status === 403, show(av2b));
  const { names: afterSus } = await listFor(donorA, `&lat=${HOSPITAL.lat}&lng=${HOSPITAL.lng}`);
  check("  and is no longer listed", !afterSus.includes("rider2"), afterSus.join(","));

  // ---------------------------------------------------------------
  console.log("\n— Stats and notification privacy —");
  const st = await api("GET", "/api/admin/stats", admin.token);
  const sr = st.data?.stats;
  check("admin stats include riders and rides",
    ["approved", "pending", "availableNow"].every((k) => typeof sr?.riders?.[k] === "number") &&
      ["active", "completed"].every((k) => typeof sr?.rides?.[k] === "number") && sr.rides.completed >= 2,
    JSON.stringify({ riders: sr?.riders, rides: sr?.rides }));

  const donorPhones = [donorA.phone, donorB.phone];
  const riderPhones = [rider1.phone, rider2.phone, rider3.phone];
  let leak = null;
  for (const r of [rider1, rider2, rider3]) {
    for (const n of await notes(r)) if (donorPhones.some((p) => JSON.stringify(n).includes(p))) leak = n;
  }
  for (const d of [donorA, donorB]) {
    for (const n of await notes(d)) {
      if (riderPhones.some((p) => JSON.stringify(n).includes(p)) && !/accepted/.test(n.message)) leak = n;
    }
  }
  check("no notification reveals a phone number except the donor's 'accepted' notice", !leak, JSON.stringify(leak));
};

const cleanup = async () => {
  try {
    const userIds = created.userIds;
    const [rides, riders, n, r, p, u] = await Promise.all([
      RideRequest.deleteMany({ $or: [{ donor: { $in: userIds } }, { rider: { $in: userIds } }, { bloodRequest: { $in: created.requestIds } }] }),
      RiderProfile.deleteMany({ user: { $in: userIds } }),
      Notification.deleteMany({ $or: [{ user: { $in: userIds } }, { relatedRequest: { $in: created.requestIds } }] }),
      BloodRequest.deleteMany({ _id: { $in: created.requestIds } }),
      DonorProfile.deleteMany({ _id: { $in: created.profileIds } }),
      User.deleteMany({ _id: { $in: userIds }, name: /^ZZ Ride / }),
    ]);
    console.log(
      `\n🧹 Test data removed: ${u.deletedCount} users, ${p.deletedCount} donor profiles, ${r.deletedCount} requests, ` +
        `${riders.deletedCount} rider profiles, ${rides.deletedCount} rides, ${n.deletedCount} notifications`
    );
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ Ride ... ${RUN}" data manually):`, err.message);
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
