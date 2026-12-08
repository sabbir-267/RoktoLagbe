// server/src/scripts/bankDonorTests.js
//
// A blood bank's own donor list and donation records:
//   - only that bank's staff can see or change the list (not admins, other banks, normal users or guests)
//   - the public only sees the bank's stock
//   - staff can record donations only for donors in their own list
//   - a record has name, blood group, date, place and an optional picture
//
// Needs the API running (npm run dev). Creates its own "ZZ BankDonor" users and banks
// directly in MongoDB and removes them at the end.
// Run: npm run test:bankdonors

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import BloodBank from "../models/BloodBank.js";
import BankDonor from "../models/BankDonor.js";
import BankDonation from "../models/BankDonation.js";
import InventoryBatch from "../models/InventoryBatch.js";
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

const api = async (method, path, token, body, rawType) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (rawType) {
    headers["Content-Type"] = rawType;
    payload = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  if (res.status === 429) throw new Error(`Rate limited (429) on ${method} ${path}. Restart the server.`);
  const type = res.headers.get("content-type") || "";
  if (type.startsWith("image/")) return { status: res.status, type, bytes: Buffer.from(await res.arrayBuffer()) };
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
};

const created = { userIds: [], bankIds: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199996" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const makeBank = async (label, isApproved = true) => {
  const b = await BloodBank.create({ name: `ZZ BankDonor ${label} ${RUN}`, phone: "01700000000", district: "Dhaka", isApproved });
  created.bankIds.push(b._id);
  return String(b._id);
};

const makeUser = async (label, role = "user", bloodBank) => {
  const phone = await freePhone();
  const user = await User.create({
    name: `ZZ BankDonor ${label} ${RUN}`,
    phone,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    role,
    ...(bloodBank ? { bloodBank } : {}),
  });
  created.userIds.push(user._id);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { id: String(user._id), phone, token: r.data.token };
};

// Smallest valid PNG (1×1)
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const isoDay = (msAgo) => new Date(Date.now() - msAgo).toISOString().slice(0, 10);

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const bankA = await makeBank("A");
  const bankB = await makeBank("B");
  const staffA = await makeUser("StaffA", "bank_staff", bankA);
  const staffB = await makeUser("StaffB", "bank_staff", bankB);
  const admin = await makeUser("Admin", "admin");
  const user = await makeUser("User");
  const appUser = await makeUser("AppUser"); // an app account that is not in any bank's list

  console.log("— Staff keep their own donor list —");
  const add = await api("POST", `/api/banks/${bankA}/donors`, staffA.token, { name: "Rahim Uddin", bloodGroup: "b+", phone: "+8801711000001" });
  check("staff add a donor (201)", add.status === 201, `status ${add.status} ${JSON.stringify(add.data)}`);
  const donor = add.data?.donor;
  check("  name, blood group and phone are saved (phone normalised)",
    donor?.name === "Rahim Uddin" && donor.bloodGroup === "B+" && donor.phone === "01711000001", JSON.stringify(donor));
  const dup = await api("POST", `/api/banks/${bankA}/donors`, staffA.token, { name: "Rahim again", bloodGroup: "B+", phone: "01711000001" });
  check("the same phone can't be added twice to one list (409)", dup.status === 409, `status ${dup.status}`);
  const otherBankSame = await api("POST", `/api/banks/${bankB}/donors`, staffB.token, { name: "Rahim Uddin", bloodGroup: "B+", phone: "01711000001" });
  check("another bank can keep the same person in its own list (201)", otherBankSame.status === 201, `status ${otherBankSame.status}`);
  const donorB = otherBankSame.data?.donor;
  const bad = await api("POST", `/api/banks/${bankA}/donors`, staffA.token, { name: "X", bloodGroup: "Z+", phone: "123" });
  check("bad name, group and phone are rejected (400)", bad.status === 400, `status ${bad.status}`);
  const second = await api("POST", `/api/banks/${bankA}/donors`, staffA.token, { name: "Karim Mia", bloodGroup: "O-", phone: "01811000002" });

  const list = await api("GET", `/api/banks/${bankA}/donors`, staffA.token);
  check("staff see their list (2 donors)", list.status === 200 && list.data?.total === 2, JSON.stringify(list.data));
  const search = await api("GET", `/api/banks/${bankA}/donors?q=karim`, staffA.token);
  check("  search by name", search.data?.donors?.length === 1 && search.data.donors[0].name === "Karim Mia", JSON.stringify(search.data?.donors));
  const byPhone = await api("GET", `/api/banks/${bankA}/donors?q=1711000`, staffA.token);
  check("  search by phone", byPhone.data?.donors?.length === 1 && byPhone.data.donors[0].name === "Rahim Uddin");
  const byGroup = await api("GET", `/api/banks/${bankA}/donors?bloodGroup=O-`, staffA.token);
  check("  filter by blood group", byGroup.data?.donors?.length === 1 && byGroup.data.donors[0].bloodGroup === "O-");

  const edit = await api("PATCH", `/api/banks/${bankA}/donors/${second.data?.donor?.id}`, staffA.token, { name: "Karim Mia Jr" });
  check("staff edit a donor (200)", edit.status === 200 && edit.data?.donor?.name === "Karim Mia Jr", JSON.stringify(edit.data));

  console.log("\n— Nobody else can see the donor list —");
  for (const [who, token] of [["admin", admin.token], ["a normal user", user.token], ["another bank's staff", staffB.token]]) {
    const r = await api("GET", `/api/banks/${bankA}/donors`, token);
    check(`${who} cannot see it (403)`, r.status === 403, `status ${r.status}`);
  }
  const guest = await api("GET", `/api/banks/${bankA}/donors`);
  check("a guest cannot see it (401)", guest.status === 401, `status ${guest.status}`);
  const xEdit = await api("PATCH", `/api/banks/${bankB}/donors/${donor?.id}`, staffB.token, { name: "Hacked" });
  check("another bank's staff can't edit it through their own bank (404)", xEdit.status === 404, `status ${xEdit.status}`);
  const pub = await api("GET", `/api/banks/${bankA}`);
  check("the public bank page shows stock only, no donors",
    pub.status === 200 && pub.data?.stock && !JSON.stringify(pub.data).includes("01711000001"), JSON.stringify(pub.data).slice(0, 200));

  console.log("\n— Recording donations —");
  const rec = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, {
    donor: donor?.id, donatedAt: isoDay(10 * DAY), place: "Mobile camp, Dhaka University", addToStock: true,
  });
  check("staff record a donation for their donor (201)", rec.status === 201, `status ${rec.status} ${JSON.stringify(rec.data)}`);
  const r1 = rec.data?.record;
  check("  record has name, blood group, date and place",
    r1?.name === "Rahim Uddin" && r1.bloodGroup === "B+" && r1.donatedAt && r1.place === "Mobile camp, Dhaka University" && r1.hasPhoto === false,
    JSON.stringify(r1));
  const batch = await InventoryBatch.findOne({ bloodBank: bankA }).lean();
  check("  'add to stock' added 1 unit of B+", batch?.bloodGroup === "B+" && batch.units === 1, JSON.stringify(batch));
  const d1 = (await api("GET", `/api/banks/${bankA}/donors?q=rahim`, staffA.token)).data?.donors?.[0];
  check("  the donor's last donation and count are updated", d1?.totalDonations === 1 && d1.lastDonatedAt?.slice(0, 10) === isoDay(10 * DAY), JSON.stringify(d1));

  const tooSoon = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: donor?.id, donatedAt: isoDay(0) });
  check("a second donation inside the rest gap is refused (409)", tooSoon.status === 409, `status ${tooSoon.status} ${tooSoon.data?.message}`);
  const old = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: donor?.id, donatedAt: isoDay(400 * DAY) });
  check("an older donation can be added to the history (201)", old.status === 201, `status ${old.status} ${JSON.stringify(old.data)}`);
  check("  with the bank's name as the default place", old.data?.record?.place === `ZZ BankDonor A ${RUN}`, old.data?.record?.place);
  const oldStock = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, {
    donor: second.data?.donor?.id, donatedAt: isoDay(300 * DAY), place: "National Institute of Neuro Sciences Hospital", addToStock: true,
  });
  check("an old donation with 'add to stock' ticked is still recorded (201), without stock",
    oldStock.status === 201 && oldStock.data?.stockSkipped === true && oldStock.data.record?.addedToStock === false,
    `status ${oldStock.status} ${JSON.stringify(oldStock.data)}`);
  check("  numbered as the bank's 1st (oldest so far) and the donor's 1st",
    oldStock.data?.record?.number === 2 && oldStock.data.record.donorNumber === 1, JSON.stringify(oldStock.data?.record));
  const future = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: donor?.id, donatedAt: isoDay(-2 * DAY) });
  check("a future date is refused (400)", future.status === 400, `status ${future.status}`);
  const bdToday = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const today = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: second.data?.donor?.id, donatedAt: bdToday });
  check("today's date in Bangladesh is accepted at any hour (201)", today.status === 201, `status ${today.status} ${JSON.stringify(today.data)}`);
  const noDate = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: second.data?.donor?.id });
  check("the date of donation is required (400)", noDate.status === 400, `status ${noDate.status}`);

  console.log("\n— Staff can't record other people's donations —");
  const appRec = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: appUser.id, donatedAt: isoDay(1 * DAY) });
  check("an app user's account id is refused (404)", appRec.status === 404, `status ${appRec.status}`);
  const xRec = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: donorB?.id, donatedAt: isoDay(1 * DAY) });
  check("another bank's donor is refused (404)", xRec.status === 404, `status ${xRec.status}`);
  const xRec2 = await api("POST", `/api/banks/${bankB}/donor-donations`, staffA.token, { donor: donorB?.id, donatedAt: isoDay(1 * DAY) });
  check("recording at another bank is refused (403)", xRec2.status === 403, `status ${xRec2.status}`);
  const aRec = await api("POST", `/api/banks/${bankA}/donor-donations`, admin.token, { donor: donor?.id, donatedAt: isoDay(200 * DAY) });
  check("an admin can't record either (403)", aRec.status === 403, `status ${aRec.status}`);
  const oldRoute = await api("POST", `/api/banks/${bankA}/donations`, staffA.token, { phone: appUser.phone });
  check("the old 'record an app user by phone' route is gone (404)", oldRoute.status === 404, `status ${oldRoute.status}`);
  check("no records were created by those attempts", (await BankDonation.countDocuments({ bloodBank: { $in: created.bankIds } })) === 4);

  console.log("\n— Numbering and editing past records —");
  const nums = await api("GET", `/api/banks/${bankA}/donor-donations`, staffA.token);
  const byId = Object.fromEntries((nums.data?.records || []).map((r) => [r.id, r]));
  // Oldest first: Rahim 400d (#1), Karim 300d (#2), Rahim 10d (#3), Karim today (#4)
  check("records are numbered in date order across the bank (#1 oldest … #4 newest)",
    nums.data?.records?.map((r) => r.number).join(",") === "4,3,2,1" && nums.data.bankTotal === 4, JSON.stringify(nums.data?.records?.map((r) => [r.name, r.number, r.donorNumber])));
  check("  and per donor (Rahim's 2nd donation)", byId[r1?.id]?.donorNumber === 2, JSON.stringify(byId[r1?.id]));
  const ed = await api("PATCH", `/api/banks/${bankA}/donor-donations/${oldStock.data?.record?.id}`, staffA.token, {
    donatedAt: isoDay(500 * DAY), place: "Dhaka Medical College Hospital",
  });
  check("staff correct a past record's date and place (200)",
    ed.status === 200 && ed.data?.record?.place === "Dhaka Medical College Hospital" && ed.data.record.donatedAt.slice(0, 10) === isoDay(500 * DAY) && ed.data.record.number === 1,
    `status ${ed.status} ${JSON.stringify(ed.data)}`);
  const edClash = await api("PATCH", `/api/banks/${bankA}/donor-donations/${r1?.id}`, staffA.token, { donatedAt: isoDay(380 * DAY) });
  check("an edit that breaks the rest gap is refused (409)", edClash.status === 409, `status ${edClash.status}`);
  const edSame = await api("PATCH", `/api/banks/${bankA}/donor-donations/${r1?.id}`, staffA.token, { donatedAt: isoDay(12 * DAY) });
  check("moving a record by a couple of days doesn't clash with itself (200)", edSame.status === 200, `status ${edSame.status} ${JSON.stringify(edSame.data)}`);
  const batchAfter = await InventoryBatch.findOne({ bloodBank: bankA }).lean();
  check("  its stock unit follows the corrected date", batchAfter?.collectedAt?.toISOString().slice(0, 10) === isoDay(12 * DAY), JSON.stringify(batchAfter));
  const xEd = await api("PATCH", `/api/banks/${bankB}/donor-donations/${r1?.id}`, staffB.token, { place: "Hacked" });
  check("another bank's staff can't edit it (404)", xEd.status === 404, `status ${xEd.status}`);
  const aEd = await api("PATCH", `/api/banks/${bankA}/donor-donations/${r1?.id}`, admin.token, { place: "Hacked" });
  check("an admin can't edit it (403)", aEd.status === 403, `status ${aEd.status}`);

  console.log("\n— Present address and the donor's own donation number —");
  const withAddr = await api("POST", `/api/banks/${bankA}/donors`, staffA.token, {
    name: "Selina Akter", bloodGroup: "A+", phone: "01911000003", address: "House 12, Road 5, Mirpur, Dhaka",
  });
  check("a donor can be added with a present address (201)", withAddr.status === 201 && withAddr.data?.donor?.address === "House 12, Road 5, Mirpur, Dhaka", JSON.stringify(withAddr.data));
  const selina = withAddr.data?.donor;
  const byAddr = await api("GET", `/api/banks/${bankA}/donors?q=mirpur`, staffA.token);
  check("  and found by searching the address", byAddr.data?.donors?.length === 1 && byAddr.data.donors[0].id === selina?.id);
  const addrEdit = await api("PATCH", `/api/banks/${bankA}/donors/${selina?.id}`, staffA.token, { address: "Uttara, Dhaka" });
  check("  and the address can be changed", addrEdit.data?.donor?.address === "Uttara, Dhaka", JSON.stringify(addrEdit.data));
  const longAddr = await api("PATCH", `/api/banks/${bankA}/donors/${selina?.id}`, staffA.token, { address: "x".repeat(201) });
  check("  but not longer than 200 characters (400)", longAddr.status === 400, `status ${longAddr.status}`);

  const n43 = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: selina?.id, donatedAt: isoDay(200 * DAY), donorNumber: 43 });
  check("staff record a donation as the donor's 43rd (201)", n43.status === 201 && n43.data?.record?.donorNumber === 43, `status ${n43.status} ${JSON.stringify(n43.data)}`);
  const n44 = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: selina?.id, donatedAt: isoDay(30 * DAY) });
  check("  the next one continues as the 44th", n44.data?.record?.donorNumber === 44, JSON.stringify(n44.data?.record));
  const sel = (await api("GET", `/api/banks/${bankA}/donors?q=selina`, staffA.token)).data?.donors?.[0];
  check("  the donor's total counts the earlier donations (44, 2 recorded here)", sel?.totalDonations === 44 && sel.recordedDonations === 2 && sel.earlierDonations === 42, JSON.stringify(sel));
  const tooLow = await api("PATCH", `/api/banks/${bankA}/donor-donations/${n44.data?.record?.id}`, staffA.token, { donorNumber: 1 });
  check("a number lower than the records before it is refused (400)", tooLow.status === 400 && /1 recorded donation before/.test(tooLow.data?.message || ""), `status ${tooLow.status} ${tooLow.data?.message}`);
  const fix = await api("PATCH", `/api/banks/${bankA}/donor-donations/${n43.data?.record?.id}`, staffA.token, { donorNumber: 40 });
  check("staff correct the number on a past record (now 40th, next 41st)", fix.status === 200 && fix.data?.record?.donorNumber === 40, JSON.stringify(fix.data));
  const selRecs = await api("GET", `/api/banks/${bankA}/donor-donations?donor=${selina?.id}`, staffA.token);
  check("  every record of the donor follows", selRecs.data?.records?.map((r) => r.donorNumber).join(",") === "41,40", JSON.stringify(selRecs.data?.records?.map((r) => r.donorNumber)));
  const badNum = await api("POST", `/api/banks/${bankA}/donor-donations`, staffA.token, { donor: selina?.id, donatedAt: isoDay(0), donorNumber: 0.5 });
  check("the number must be a whole number (400)", badNum.status === 400, `status ${badNum.status}`);
  await api("DELETE", `/api/banks/${bankA}/donors/${selina?.id}`, staffA.token);

  console.log("\n— The bank's serial number (#) —");
  const before130 = (await api("GET", `/api/banks/${bankA}/donor-donations`, staffA.token)).data;
  const recs = before130?.records || [];
  const [newest, second2] = recs;
  const oldest = recs[recs.length - 1];
  const s130 = await api("PATCH", `/api/banks/${bankA}/donor-donations/${newest?.id}`, staffA.token, { number: 130 });
  check("staff change the newest record's serial to #130 (200)", s130.status === 200 && s130.data?.record?.number === 130, `status ${s130.status} ${JSON.stringify(s130.data)}`);
  const after130 = (await api("GET", `/api/banks/${bankA}/donor-donations`, staffA.token)).data;
  check("  the records before it follow (#129 …) and the total counts the earlier ones",
    after130?.records?.[1]?.id === second2?.id && after130.records[1].number === 129 && after130.bankTotal === 130 &&
      after130.bankRecorded === recs.length && after130.bankEarlier === 130 - recs.length,
    JSON.stringify({ n: after130?.records?.map((r) => r.number), t: after130?.bankTotal }));
  const sLow = await api("PATCH", `/api/banks/${bankA}/donor-donations/${second2?.id}`, staffA.token, { number: 1 });
  check("a serial lower than the records before it is refused (400)", sLow.status === 400, `status ${sLow.status} ${sLow.data?.message}`);
  const xSerial = await api("PATCH", `/api/banks/${bankA}/donor-donations/${newest?.id}`, staffB.token, { number: 5 });
  check("another bank's staff can't change it (403)", xSerial.status === 403, `status ${xSerial.status}`);
  const sBack = await api("PATCH", `/api/banks/${bankA}/donor-donations/${oldest?.id}`, staffA.token, { number: 1 });
  check("setting the oldest back to #1 restores the plain numbering", sBack.status === 200 && sBack.data?.record?.number === 1, JSON.stringify(sBack.data));

  console.log("\n— Optional picture —");
  const up = await api("PUT", `/api/banks/${bankA}/donor-donations/${r1?.id}/photo`, staffA.token, PNG, "image/png");
  check("staff attach a picture (200)", up.status === 200 && up.data?.record?.hasPhoto === true, `status ${up.status} ${JSON.stringify(up.data)}`);
  const fake = await api("PUT", `/api/banks/${bankA}/donor-donations/${r1?.id}/photo`, staffA.token, Buffer.from("not an image at all"), "image/png");
  check("a file that isn't a picture is refused (400)", fake.status === 400, `status ${fake.status}`);
  const get = await api("GET", `/api/banks/${bankA}/donor-donations/${r1?.id}/photo`, staffA.token);
  check("staff can view the picture", get.status === 200 && get.type === "image/png" && get.bytes?.equals(PNG), `status ${get.status} ${get.type}`);
  for (const [who, token] of [["admin", admin.token], ["another bank's staff", staffB.token], ["a normal user", user.token]]) {
    const r = await api("GET", `/api/banks/${bankA}/donor-donations/${r1?.id}/photo`, token);
    check(`${who} cannot view the picture (403)`, r.status === 403, `status ${r.status}`);
  }
  const listRecs = await api("GET", `/api/banks/${bankA}/donor-donations`, staffA.token);
  check("records list, newest first, without picture bytes",
    listRecs.data?.records?.length === 4 && listRecs.data.records[1].id === r1?.id && listRecs.data.records[1].hasPhoto === true &&
      !JSON.stringify(listRecs.data).includes("\"data\""),
    JSON.stringify(listRecs.data?.records));
  const perDonor = await api("GET", `/api/banks/${bankA}/donor-donations?donor=${second.data?.donor?.id}`, staffA.token);
  check("records can be filtered to one donor", perDonor.status === 200 && perDonor.data?.records?.length === 2 && perDonor.data.records[0].name === "Karim Mia Jr" && perDonor.data.bankTotal === 4);
  const noPhoto = await api("DELETE", `/api/banks/${bankA}/donor-donations/${r1?.id}/photo`, staffA.token);
  check("staff remove the picture (200)", noPhoto.status === 200 && noPhoto.data?.record?.hasPhoto === false, `status ${noPhoto.status}`);

  console.log("\n— Removing —");
  const delRec = await api("DELETE", `/api/banks/${bankA}/donor-donations/${r1?.id}`, staffA.token);
  check("staff delete a record (200) and its unused stock unit", delRec.status === 200 && delRec.data?.stockRemoved === true, JSON.stringify(delRec.data));
  const d2 = (await api("GET", `/api/banks/${bankA}/donors?q=rahim`, staffA.token)).data?.donors?.[0];
  check("  the donor's count and last date follow", d2?.totalDonations === 1 && d2.lastDonatedAt?.slice(0, 10) === isoDay(400 * DAY), JSON.stringify(d2));
  const delDonor = await api("DELETE", `/api/banks/${bankA}/donors/${donor?.id}`, staffA.token);
  check("staff remove a donor together with their records", delDonor.status === 200 && delDonor.data?.recordsRemoved === 1, JSON.stringify(delDonor.data));
  const xDel = await api("DELETE", `/api/banks/${bankB}/donors/${second.data?.donor?.id}`, staffB.token);
  check("another bank's staff can't delete it (404)", xDel.status === 404, `status ${xDel.status}`);
};

const cleanup = async () => {
  try {
    const bankIds = created.bankIds;
    const [r, d, b, u, k] = await Promise.all([
      BankDonation.deleteMany({ bloodBank: { $in: bankIds } }),
      BankDonor.deleteMany({ bloodBank: { $in: bankIds } }),
      InventoryBatch.deleteMany({ bloodBank: { $in: bankIds } }),
      User.deleteMany({ _id: { $in: created.userIds }, name: /^ZZ BankDonor / }),
      BloodBank.deleteMany({ _id: { $in: bankIds }, name: /^ZZ BankDonor / }),
    ]);
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${k.deletedCount} banks, ${d.deletedCount} donors, ${r.deletedCount} records, ${b.deletedCount} batches`);
  } catch (err) {
    console.error(`Cleanup failed (delete "ZZ BankDonor ... ${RUN}" data manually):`, err.message);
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
