// server/src/scripts/donationHistoryTests.js
//
// Donation history and automatic "last donation date" reset:
//   - two-sided confirmation: the requester AND the donor confirm (either order) → history entry,
//     date reset, +1 total. One side alone records nothing.
//   - either side can undo (restores the previous date) or cancel the donation (frees the donor)
//   - a date the donor types becomes a self-reported entry; a later confirmation/bank record of the
//     same donation replaces it instead of counting twice
//   - legacy profiles (date but no records) still show an entry
//
// Needs the API running (npm run dev). Creates "ZZ DonHist" users/banks/requests in MongoDB and
// removes them at the end. Run: npm run test:donations

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import BloodRequest from "../models/BloodRequest.js";
import BloodBank from "../models/BloodBank.js";
import Donation from "../models/Donation.js";
import InventoryBatch from "../models/InventoryBatch.js";
import Notification from "../models/Notification.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();
const DAY = 24 * 60 * 60 * 1000;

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

const created = { userIds: [], requestIds: [], bankIds: [], profileIds: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199996" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const makeUser = async (label, extra = {}) => {
  const phone = await freePhone();
  const user = await User.create({
    name: `ZZ DonHist ${label} ${RUN}`,
    phone,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    role: "user",
    ...extra,
  });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { id: String(user._id), phone, token: r.data.token };
};

const makeDonor = async (label, lastDonationDate) => {
  const u = await makeUser(label, { email: `zz-donhist-${label.toLowerCase()}-${RUN.toLowerCase()}@example.com`, isEmailVerified: true });
  const p = await DonorProfile.create({
    user: u.id,
    bloodGroup: "O+",
    dateOfBirth: new Date("1998-05-10"),
    district: "Dhaka",
    ...(lastDonationDate ? { lastDonationDate } : {}),
  });
  created.profileIds.push(p._id);
  return { ...u, profileId: String(p._id) };
};

const makeRequest = async (requester, donors) => {
  const r = await BloodRequest.create({
    requester: requester.id,
    patientName: `ZZ DonHist Patient ${RUN}`,
    bloodGroup: "O+",
    unitsNeeded: 2,
    hospital: "Dhaka Medical College Hospital",
    district: "Dhaka",
    contactPhone: requester.phone,
    neededBy: new Date(Date.now() + 2 * DAY),
    matchedDonors: donors.map(([d, response]) => ({ donor: d.profileId, matchScore: 50, response, notifiedAt: new Date() })),
  });
  created.requestIds.push(r._id);
  return String(r._id);
};

const profile = (d) => DonorProfile.findById(d.profileId).lean();
const sameDay = (a, b) => !!a && !!b && Math.abs(new Date(a) - new Date(b)) < DAY;

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const oldDate = new Date(Date.now() - 200 * DAY);
  const requester = await makeUser("Requester");
  const stranger = await makeUser("Stranger");
  const admin = await makeUser("Admin", { role: "admin" });
  const donorA = await makeDonor("DonorA", oldDate); // eligible, donated 200 days ago
  const donorB = await makeDonor("DonorB"); // will self-report first
  const pendingDonor = await makeDonor("Pending");
  const reqId = await makeRequest(requester, [[donorA, "accepted"], [donorB, "accepted"], [pendingDonor, "pending"]]);

  console.log("— Requester confirms a donation —");
  const s1 = await api("POST", `/api/requests/${reqId}/donations/${donorA.profileId}`, stranger.token, {});
  check("someone else cannot confirm (403)", s1.status === 403, `status ${s1.status}`);
  const p1 = await api("POST", `/api/requests/${reqId}/donations/${pendingDonor.profileId}`, requester.token, {});
  check("a donor who didn't accept cannot be confirmed (404)", p1.status === 404, `status ${p1.status}`);
  const fut = await api("POST", `/api/requests/${reqId}/donations/${donorA.profileId}`, requester.token, {
    donatedAt: new Date(Date.now() + 3 * DAY).toISOString(),
  });
  check("a future date is rejected (400)", fut.status === 400, `status ${fut.status}`);

  const half = await api("POST", `/api/requests/${reqId}/donations/${donorA.profileId}`, requester.token, {});
  check("requester confirms: waits for the donor (200)", half.status === 200 && half.data?.state?.requesterConfirmed && !half.data.state.recorded, `status ${half.status} ${JSON.stringify(half.data)}`);
  let pa = await profile(donorA);
  check("  nothing recorded yet (date and total unchanged)", sameDay(pa.lastDonationDate, oldDate) && (pa.totalDonations || 0) === 0, `${pa.lastDonationDate} total ${pa.totalDonations}`);
  check("  donor was asked to confirm", !!(await Notification.findOne({ user: donorA.id, relatedRequest: reqId, title: /Please confirm/ }).lean()));
  const again0 = await api("POST", `/api/requests/${reqId}/donations/${donorA.profileId}`, requester.token, {});
  check("  requester confirming again is refused (409)", again0.status === 409, `status ${again0.status}`);
  const seen = await api("GET", `/api/requests/${reqId}`, donorA.token);
  check("  donor's request page shows the requester confirmed", seen.data?.request?.myDonation?.requesterConfirmed === true && seen.data.request.myDonation.donorConfirmed === false, JSON.stringify(seen.data?.request?.myDonation));
  const notMine = await api("POST", `/api/requests/${reqId}/donations/me`, stranger.token, {});
  check("someone who isn't a donor on it can't confirm as donor (403)", notMine.status === 403, `status ${notMine.status}`);

  const c1 = await api("POST", `/api/requests/${reqId}/donations/me`, donorA.token, {});
  check("donor confirms too: donation recorded (201)", c1.status === 201 && c1.data?.state?.recorded, `status ${c1.status} ${JSON.stringify(c1.data)}`);
  pa = await profile(donorA);
  check("last donation date reset to today", sameDay(pa.lastDonationDate, new Date()), `${pa.lastDonationDate}`);
  check("total donations went up by 1", pa.totalDonations === 1, `total ${pa.totalDonations}`);
  check("response shows the next eligible date (~120 days)", c1.data?.donor?.nextEligibleDate && new Date(c1.data.donor.nextEligibleDate) > new Date(Date.now() + 100 * DAY));
  const again = await api("POST", `/api/requests/${reqId}/donations/${donorA.profileId}`, requester.token, {});
  check("confirming a recorded donation is refused (409)", again.status === 409, `status ${again.status}`);

  const resp = await api("GET", `/api/requests/${reqId}/responses`, requester.token);
  const rowA = resp.data?.accepted?.find((d) => String(d.donorId) === donorA.profileId);
  check("responses mark the donor as confirmed", rowA?.donationConfirmed === true, JSON.stringify(rowA));

  const histA = await api("GET", "/api/donors/me/donations", donorA.token);
  const reqEntry = histA.data?.donations?.find((d) => d.source === "request");
  check("donor's history has the confirmed donation", !!reqEntry, JSON.stringify(histA.data));
  check("  with hospital and request link", reqEntry?.hospital === "Dhaka Medical College Hospital" && String(reqEntry?.requestId) === reqId);
  check("  and the older profile date as a self-reported entry", histA.data?.donations?.some((d) => d.source === "self" && sameDay(d.donatedAt, oldDate)));
  const note = await Notification.findOne({ user: donorA.id, relatedRequest: reqId, title: /Donation confirmed/ }).lean();
  check("donor was notified", !!note);

  const avail = await api("GET", `/api/donors/me`, donorA.token);
  check("donor now shows as not eligible", avail.data?.donor?.isEligible === false || avail.data?.donor?.eligibleNow === false || avail.data?.donor?.nextEligibleDate > new Date().toISOString(), JSON.stringify(avail.data?.donor && { e: avail.data.donor.isEligible, n: avail.data.donor.nextEligibleDate }));

  console.log("\n— Undo —");
  const u1 = await api("DELETE", `/api/requests/${reqId}/donations/${donorA.profileId}`, stranger.token);
  check("someone else cannot undo (403)", u1.status === 403, `status ${u1.status}`);
  const u2 = await api("DELETE", `/api/requests/${reqId}/donations/me`, donorA.token);
  check("the donor can undo too (200)", u2.status === 200 && u2.data?.state && !u2.data.state.recorded && !u2.data.state.requesterConfirmed, `status ${u2.status} ${JSON.stringify(u2.data)}`);
  check("  requester was told", !!(await Notification.findOne({ user: requester.id, relatedRequest: reqId, title: /undone/ }).lean()));
  pa = await profile(donorA);
  check("previous last donation date restored", sameDay(pa.lastDonationDate, oldDate), `${pa.lastDonationDate}`);
  check("total back to 0", pa.totalDonations === 0, `total ${pa.totalDonations}`);
  const left = await Donation.countDocuments({ donor: donorA.profileId, source: "request" });
  check("the confirmed record was removed", left === 0, `${left} left`);

  console.log("\n— Self-reported, then confirmed (no double counting) —");
  const today = new Date().toISOString().slice(0, 10);
  const put = await api("PUT", "/api/donors/me", donorB.token, {
    bloodGroup: "O+",
    dateOfBirth: "1998-05-10",
    district: "Dhaka",
    lastDonationDate: today,
  });
  check("donor sets their own last donation date (200)", put.status === 200, `status ${put.status} ${JSON.stringify(put.data)}`);
  let selfRows = await Donation.find({ donor: donorB.profileId }).lean();
  check("a self-reported history entry was added", selfRows.length === 1 && selfRows[0].source === "self", JSON.stringify(selfRows));
  await api("PUT", "/api/donors/me", donorB.token, { bloodGroup: "O+", dateOfBirth: "1998-05-10", district: "Dhaka", lastDonationDate: today });
  selfRows = await Donation.find({ donor: donorB.profileId }).lean();
  check("saving the same date again adds nothing", selfRows.length === 1, `${selfRows.length} rows`);
  let pb = await profile(donorB);
  check("self-reported does not add to total donations", (pb.totalDonations || 0) === 0, `total ${pb.totalDonations}`);

  // Donor confirms first this time; the requester completes it
  const d2 = await api("POST", `/api/requests/${reqId}/donations/me`, donorB.token, {});
  check("donor confirms first: waits for the requester (200)", d2.status === 200 && d2.data?.state?.donorConfirmed && !d2.data.state.recorded, `status ${d2.status} ${JSON.stringify(d2.data)}`);
  check("  requester was asked to confirm", !!(await Notification.findOne({ user: requester.id, relatedRequest: reqId, title: /says they donated/ }).lean()));
  const respB = await api("GET", `/api/requests/${reqId}/responses`, requester.token);
  const rowB = respB.data?.accepted?.find((d) => String(d.donorId) === donorB.profileId);
  check("  requester's list shows the donor confirmed", rowB?.donorConfirmed === true && rowB.requesterConfirmed === false && rowB.donationConfirmed === false, JSON.stringify(rowB));
  const c2 = await api("POST", `/api/requests/${reqId}/donations/${donorB.profileId}`, requester.token, {});
  check("requester confirms the same donation (201)", c2.status === 201, `status ${c2.status} ${JSON.stringify(c2.data)}`);
  const rowsB = await Donation.find({ donor: donorB.profileId }).lean();
  check("the self entry was upgraded, not duplicated", rowsB.length === 1 && rowsB[0].source === "request" && rowsB[0].status === "verified", JSON.stringify(rowsB.map((r) => r.source)));
  pb = await profile(donorB);
  check("total donations is now 1", pb.totalDonations === 1, `total ${pb.totalDonations}`);

  console.log("\n— Leaderboard —");
  const board = await api("GET", "/api/donors/leaderboard?period=month&limit=100", donorB.token);
  const onBoard = (d) => board.data?.leaders?.some((l) => String(l.donorId) === d.profileId);
  check("a donor confirmed through a request appears on the leaderboard", onBoard(donorB), JSON.stringify(board.data?.me));
  check("  and sees their own rank", board.data?.me?.onBoard === true && board.data.me.donations === 1, JSON.stringify(board.data?.me));
  check("an undone confirmation does not count", !onBoard(donorA));
  const boardLegacy = await api("GET", "/api/donors/leaderboard?period=all&limit=100");
  check("self-reported dates don't put anyone on the board", !boardLegacy.data?.leaders?.some((l) => String(l.donorId) === donorA.profileId));

  console.log("\n— Marking a request fulfilled confirms for the requester —");
  const donorE = await makeDonor("DonorE", new Date(Date.now() - 300 * DAY));
  const donorF = await makeDonor("DonorF");
  const req2 = await makeRequest(requester, [[donorE, "accepted"], [donorF, "accepted"]]);
  const ful = await api("PATCH", `/api/requests/${req2}/status`, requester.token, {
    status: "fulfilled",
    fulfilledUnits: 1,
    donorIds: [donorE.profileId], // F said yes but didn't donate
  });
  check("requester marks the request fulfilled (200)", ful.status === 200, `status ${ful.status} ${JSON.stringify(ful.data)}`);
  check("  1 donor now waits to confirm, nothing recorded yet", ful.data?.donations?.awaitingDonor === 1 && ful.data.donations.recorded === 0, JSON.stringify(ful.data?.donations));
  const pe0 = await profile(donorE);
  check("  chosen donor's date not reset yet", (pe0.totalDonations || 0) === 0, `total ${pe0.totalDonations}`);
  const closedView = await api("GET", `/api/requests/${req2}`, donorE.token);
  check("  the donor can still open the fulfilled request", closedView.status === 200 && closedView.data?.request?.myDonation?.requesterConfirmed === true, `status ${closedView.status} ${JSON.stringify(closedView.data?.request?.myDonation)}`);
  const ce = await api("POST", `/api/requests/${req2}/donations/me`, donorE.token, {});
  check("  the donor confirms on the fulfilled request: recorded (201)", ce.status === 201, `status ${ce.status} ${JSON.stringify(ce.data)}`);
  const pe = await profile(donorE);
  check("chosen donor's last donation date reset to today", sameDay(pe.lastDonationDate, new Date()) && pe.totalDonations === 1, `${pe.lastDonationDate} total ${pe.totalDonations}`);
  const pf = await profile(donorF);
  check("unticked donor is unchanged", !pf.lastDonationDate && (pf.totalDonations || 0) === 0, `${pf.lastDonationDate} total ${pf.totalDonations}`);
  const histE = await api("GET", "/api/donors/me/donations", donorE.token);
  check("chosen donor's history shows the donation", histE.data?.donations?.some((d) => d.source === "request" && String(d.requestId) === req2));
  const board2 = await api("GET", "/api/donors/leaderboard?period=month&limit=100");
  check("chosen donor is on the leaderboard", board2.data?.leaders?.some((l) => String(l.donorId) === donorE.profileId));

  const donorG = await makeDonor("DonorG");
  const req3 = await makeRequest(requester, [[donorG, "accepted"]]);
  const ful3 = await api("PATCH", `/api/requests/${req3}/status`, requester.token, { status: "fulfilled" });
  check("fulfilling without a list confirms every accepted donor", ful3.data?.donations?.awaitingDonor === 1, JSON.stringify(ful3.data?.donations));
  await api("POST", `/api/requests/${req3}/donations/me`, donorG.token, {});
  const pg = await profile(donorG);
  check("  and once the donor confirms, their date resets", sameDay(pg.lastDonationDate, new Date()) && pg.totalDonations === 1);

  console.log("\n— Cancelling a donation —");
  const donorH = await makeDonor("DonorH");
  const donorI = await makeDonor("DonorI");
  const donorJ = await makeDonor("DonorJ");
  const req4 = await makeRequest(requester, [[donorH, "accepted"], [donorI, "accepted"], [donorJ, "accepted"]]);
  await BloodRequest.updateOne(
    { _id: req4, "matchedDonors.donor": donorH.profileId },
    { $set: { "matchedDonors.$.ride": { bookedBy: "requester", provider: "uber", status: "booked", bookedAt: new Date(), updatedAt: new Date() } } }
  );
  const sc = await api("POST", `/api/requests/${req4}/donations/${donorH.profileId}/cancel`, stranger.token, {});
  check("someone else cannot cancel (403)", sc.status === 403, `status ${sc.status}`);
  const hc = await api("POST", `/api/requests/${req4}/donations/me/cancel`, donorH.token, { reason: "Fell ill" });
  check("the donor cancels their donation (200)", hc.status === 200, `status ${hc.status} ${JSON.stringify(hc.data)}`);
  const r4 = await BloodRequest.findById(req4).lean();
  const eh = r4.matchedDonors.find((m) => String(m.donor) === donorH.profileId);
  check("  marked cancelled by the donor, with the reason", eh.response === "cancelled" && eh.cancelledBy === "donor" && eh.cancelReason === "Fell ill", JSON.stringify(eh));
  check("  their booked ride was cancelled", eh.ride?.status === "cancelled" && eh.ride.cancelledBy === "donor", JSON.stringify(eh.ride));
  check("  requester was told", !!(await Notification.findOne({ user: requester.id, relatedRequest: req4, title: /donor cancelled/i }).lean()));
  const hAgain = await api("POST", `/api/requests/${req4}/donations/me`, donorH.token, {});
  check("  a cancelled donor can't confirm (403)", hAgain.status === 403, `status ${hAgain.status}`);
  const hView = await api("GET", `/api/requests/${req4}`, donorH.token);
  check("  donor's page shows it as cancelled", hView.data?.request?.myResponse === "cancelled" && hView.data.request.myDonation?.cancelledBy === "donor", JSON.stringify(hView.data?.request?.myDonation));

  await api("POST", `/api/requests/${req4}/donations/me`, donorI.token, {});
  const ic = await api("POST", `/api/requests/${req4}/donations/${donorI.profileId}/cancel`, requester.token, {});
  check("the requester cancels a donor's donation, even one the donor confirmed (200)", ic.status === 200, `status ${ic.status} ${JSON.stringify(ic.data)}`);
  check("  donor was told", !!(await Notification.findOne({ user: donorI.id, relatedRequest: req4, title: /cancelled by the requester/ }).lean()));
  const r4b = await BloodRequest.findById(req4).lean();
  const ei = r4b.matchedDonors.find((m) => String(m.donor) === donorI.profileId);
  check("  confirmations cleared, nothing recorded", ei.response === "cancelled" && ei.cancelledBy === "requester" && !ei.donorConfirmedAt && !ei.donation, JSON.stringify(ei));
  const ri = await profile(donorI);
  check("  donor's history unchanged", (ri.totalDonations || 0) === 0 && !ri.lastDonationDate);

  const resp4 = await api("GET", `/api/requests/${req4}/responses`, requester.token);
  check("responses count 1 accepted and 2 cancelled", resp4.data?.counts?.accepted === 1 && resp4.data.counts.cancelled === 2, JSON.stringify(resp4.data?.counts));
  check("  cancelled donors are listed without their phone", resp4.data?.cancelled?.length === 2 && !JSON.stringify(resp4.data.cancelled).includes(donorH.phone), JSON.stringify(resp4.data?.cancelled));

  await api("POST", `/api/requests/${req4}/donations/me`, donorJ.token, {});
  await api("POST", `/api/requests/${req4}/donations/${donorJ.profileId}`, requester.token, {});
  const jc = await api("POST", `/api/requests/${req4}/donations/me/cancel`, donorJ.token, {});
  check("a recorded donation can't be cancelled, only undone (409)", jc.status === 409, `status ${jc.status}`);

  console.log("\n— Accepting moves a request to in progress; My requests lists it for the donor —");
  const donorK = await makeDonor("DonorK");
  const req5 = await makeRequest(requester, [[donorK, "pending"]]);
  const acc5 = await api("POST", `/api/requests/${req5}/respond`, donorK.token, { response: "accepted" });
  check("donor accepts (200)", acc5.status === 200, `status ${acc5.status} ${JSON.stringify(acc5.data)}`);
  check("  request is now in progress", (await BloodRequest.findById(req5).lean()).status === "in_progress");
  const pub = await api("GET", `/api/requests?limit=50&bloodGroup=O%2B&district=Dhaka`, donorK.token);
  const pubRow = pub.data?.requests?.find((x) => String(x.id) === req5);
  check("  still in the public list, labelled for the donor", pubRow?.status === "in_progress" && pubRow.myResponse === "accepted", JSON.stringify(pubRow && { s: pubRow.status, m: pubRow.myResponse }));
  const mineK = await api("GET", "/api/requests/mine", donorK.token);
  const rowK = mineK.data?.requests?.find((x) => String(x.id) === req5);
  check("  donor's My requests lists it as accepted", rowK?.myResponse === "accepted" && !rowK.isMine && rowK.myDonation?.recorded === false, JSON.stringify(rowK));
  const onlyAcc = await api("GET", "/api/requests/mine?role=accepted", donorK.token);
  check("  role=accepted shows only accepted ones", onlyAcc.data?.requests?.length === 1, `${onlyAcc.data?.requests?.length}`);
  const onlyPosted = await api("GET", "/api/requests/mine?role=requested", donorK.token);
  check("  role=requested shows none for this donor", onlyPosted.data?.total === 0, JSON.stringify(onlyPosted.data));
  const reqMine = await api("GET", "/api/requests/mine?role=requested", requester.token);
  const rowR = reqMine.data?.requests?.find((x) => String(x.id) === req5);
  check("  requester's My requests marks it as theirs", rowR?.isMine === true && rowR.myResponse === undefined, JSON.stringify(rowR && { i: rowR.isMine, m: rowR.myResponse }));
  const edit5 = await api("PATCH", `/api/requests/${req5}`, requester.token, { notes: "Bring your NID" });
  check("  the requester can still edit it while in progress (200)", edit5.status === 200, `status ${edit5.status} ${JSON.stringify(edit5.data)}`);
  await api("POST", `/api/requests/${req5}/donations/me/cancel`, donorK.token, {});
  check("  when the only accepted donor cancels, it goes back to open", (await BloodRequest.findById(req5).lean()).status === "open");
  const mineK2 = await api("GET", "/api/requests/mine", donorK.token);
  check("  and stays in the donor's list as cancelled", mineK2.data?.requests?.find((x) => String(x.id) === req5)?.myResponse === "cancelled");

  console.log("\n— The requester rates the donor —");
  const donorR = await makeDonor("Rated", new Date(Date.now() - 200 * DAY));
  const donorR2 = await makeDonor("Rated2", new Date(Date.now() - 200 * DAY));
  const reqR = await makeRequest(requester, [[donorR, "accepted"], [donorR2, "accepted"]]);
  const early = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, requester.token, { stars: 5 });
  check("can't rate before the donation is confirmed by both (409)", early.status === 409, `status ${early.status}`);
  await api("POST", `/api/requests/${reqR}/donations/${donorR.profileId}`, requester.token, {});
  await api("POST", `/api/requests/${reqR}/donations/me`, donorR.token, {});
  const rStranger = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, stranger.token, { stars: 1 });
  check("someone else can't rate (403)", rStranger.status === 403, `status ${rStranger.status}`);
  const rSelf = await api("PUT", `/api/requests/${reqR}/donations/me/rating`, donorR.token, { stars: 5 });
  check("the donor can't rate themself (403)", rSelf.status === 403, `status ${rSelf.status}`);
  const rAdmin = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, admin.token, { stars: 5 });
  check("an admin can't rate for the requester (403)", rAdmin.status === 403, `status ${rAdmin.status}`);
  const rBad = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, requester.token, { stars: 6 });
  check("stars must be 1 to 5 (400)", rBad.status === 400, `status ${rBad.status}`);
  const rate = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, requester.token, { stars: 4, comment: "Came on time, very kind." });
  check("requester rates the donor 4 stars (200)", rate.status === 200 && rate.data?.review?.stars === 4 && rate.data.donorRating?.avg === 4 && rate.data.donorRating.count === 1, `status ${rate.status} ${JSON.stringify(rate.data)}`);
  check("  donor is notified", !!(await Notification.findOne({ user: donorR.id, relatedRequest: reqR, title: /4-star rating/ }).lean()));
  const reRate = await api("PUT", `/api/requests/${reqR}/donations/${donorR.profileId}/rating`, requester.token, { stars: 5 });
  check("rating again changes it (still 1 rating, now 5)", reRate.data?.donorRating?.avg === 5 && reRate.data.donorRating.count === 1, JSON.stringify(reRate.data));
  const respR = await api("GET", `/api/requests/${reqR}/responses`, requester.token);
  const rowRated = respR.data?.accepted?.find((d) => String(d.donorId) === donorR.profileId);
  check("the requester's donor list shows the rating", rowRated?.review?.stars === 5 && rowRated.rating?.avg === 5, JSON.stringify(rowRated));
  const seenR = await api("GET", `/api/requests/${reqR}`, donorR.token);
  check("the donor sees the rating they got", seenR.data?.request?.myDonation?.review?.stars === 5, JSON.stringify(seenR.data?.request?.myDonation));
  const pubR = await api("GET", `/api/donors/${donorR.profileId}`, stranger.token);
  check("the donor's public profile shows ★ 5 (1)", pubR.data?.donor?.rating?.avg === 5 && pubR.data.donor.rating.count === 1, JSON.stringify(pubR.data?.donor?.rating));

  // A second request by the same requester, rated 3: average 4 over 2 ratings
  const reqR3 = await makeRequest(requester, [[donorR2, "accepted"]]);
  await BloodRequest.updateOne({ _id: reqR3, "matchedDonors.donor": donorR2.profileId }, { $set: { "matchedDonors.$.donor": donorR.profileId } });
  await DonorProfile.updateOne({ _id: donorR.profileId }, { $unset: { lastDonationDate: 1 } });
  await Donation.updateMany({ donor: donorR.profileId }, { $set: { donatedAt: new Date(Date.now() - 300 * DAY) } });
  await api("POST", `/api/requests/${reqR3}/donations/${donorR.profileId}`, requester.token, {});
  const c3 = await api("POST", `/api/requests/${reqR3}/donations/me`, donorR.token, {});
  const r3 = await api("PUT", `/api/requests/${reqR3}/donations/${donorR.profileId}/rating`, requester.token, { stars: 3 });
  check("ratings from several donations are averaged (4.0 over 2)", c3.status === 201 && r3.data?.donorRating?.avg === 4 && r3.data.donorRating.count === 2, `confirm ${c3.status} ${JSON.stringify(r3.data)}`);
  const undoR = await api("DELETE", `/api/requests/${reqR3}/donations/${donorR.profileId}`, requester.token);
  const pR = await profile(donorR);
  check("undoing a donation removes its rating from the average", undoR.status === 200 && pR.ratingAvg === 5 && pR.ratingCount === 1, `status ${undoR.status} avg ${pR.ratingAvg} count ${pR.ratingCount}`);

  console.log("\n— Rating a donor who cancelled —");
  const donorX = await makeDonor("CancelX");
  const donorY = await makeDonor("CancelY");
  const reqX = await makeRequest(requester, [[donorX, "accepted"], [donorY, "accepted"]]);
  await api("POST", `/api/requests/${reqX}/donations/me/cancel`, donorX.token, { reason: "Got sick" });
  await api("POST", `/api/requests/${reqX}/donations/${donorY.profileId}/cancel`, requester.token, {});
  const rX = await api("PUT", `/api/requests/${reqX}/donations/${donorX.profileId}/rating`, requester.token, { stars: 2, comment: "Cancelled late" });
  check("requester can rate a donor who accepted and then cancelled (200)", rX.status === 200 && rX.data?.donorRating?.avg === 2 && rX.data.donorRating.count === 1, `status ${rX.status} ${JSON.stringify(rX.data)}`);
  check("  donor is notified", !!(await Notification.findOne({ user: donorX.id, relatedRequest: reqX, title: /2-star rating/ }).lean()));
  const rY = await api("PUT", `/api/requests/${reqX}/donations/${donorY.profileId}/rating`, requester.token, { stars: 1 });
  check("but not a donor the requester cancelled themself (409)", rY.status === 409, `status ${rY.status}`);
  const respX = await api("GET", `/api/requests/${reqX}/responses`, requester.token);
  const rowX = respX.data?.cancelled?.find((d) => String(d.donorId) === donorX.profileId);
  check("the cancelled list shows the rating", rowX?.review?.stars === 2 && rowX.rating?.avg === 2, JSON.stringify(rowX));
  const seenX = await api("GET", `/api/requests/${reqX}`, donorX.token);
  check("the donor sees the rating on their cancelled donation", seenX.data?.request?.myDonation?.review?.stars === 2, JSON.stringify(seenX.data?.request?.myDonation));
  const rXs = await api("PUT", `/api/requests/${reqX}/donations/${donorX.profileId}/rating`, stranger.token, { stars: 5 });
  check("someone else still can't rate (403)", rXs.status === 403, `status ${rXs.status}`);

  console.log("\n— Legacy profiles and admin view —");
  const donorD = await makeDonor("Legacy", new Date(Date.now() - 50 * DAY));
  const histD = await api("GET", "/api/donors/me/donations", donorD.token);
  check("a profile date with no records still shows in history", histD.data?.donations?.length === 1 && histD.data.donations[0].source === "self", JSON.stringify(histD.data));
  const adm = await api("GET", `/api/admin/donors/${donorB.profileId}/donations`, admin.token);
  check("admin can view any donor's history (200)", adm.status === 200 && adm.data?.donations?.length === 1, `status ${adm.status} ${JSON.stringify(adm.data)}`);
  const notAdm = await api("GET", `/api/admin/donors/${donorB.profileId}/donations`, stranger.token);
  check("non-admins cannot (403)", notAdm.status === 403, `status ${notAdm.status}`);
};

const cleanup = async () => {
  try {
    const [d, n, r, b, k, p, u] = await Promise.all([
      Donation.deleteMany({ donor: { $in: created.profileIds } }),
      Notification.deleteMany({ $or: [{ user: { $in: created.userIds } }, { relatedRequest: { $in: created.requestIds } }] }),
      BloodRequest.deleteMany({ _id: { $in: created.requestIds } }),
      InventoryBatch.deleteMany({ bloodBank: { $in: created.bankIds } }),
      BloodBank.deleteMany({ _id: { $in: created.bankIds }, name: /^ZZ DonHist / }),
      DonorProfile.deleteMany({ _id: { $in: created.profileIds } }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ DonHist / }),
    ]);
    console.log(
      `\n🧹 Test data removed: ${u.deletedCount} users, ${p.deletedCount} donor profiles, ${r.deletedCount} requests, ` +
        `${d.deletedCount} donations, ${k.deletedCount} banks, ${b.deletedCount} batches, ${n.deletedCount} notifications`
    );
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ DonHist ... ${RUN}" data manually):`, err.message);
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
