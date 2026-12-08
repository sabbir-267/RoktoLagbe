// controllers/bankDonorController.js
// A blood bank's own donor list and the donation records of those donors.
// Every route here runs after requireOwnBankStaff, so req.params.id is the caller's own approved bank.
// Staff can only record donations for donors in their own bank's list.
import mongoose from "mongoose";
import BankDonor from "../models/BankDonor.js";
import BankDonation from "../models/BankDonation.js";
import BloodBank from "../models/BloodBank.js";
import InventoryBatch from "../models/InventoryBatch.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizePhone } from "../utils/phone.js";
import { normalizeBloodGroup } from "../utils/bloodGroup.js";
import { nextEligibleDate } from "../utils/eligibility.js";
import { defaultExpiry } from "../utils/shelfLife.js";

export const DONATION_PHOTO_MAX_BYTES = 600 * 1024;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fmtDate = (d) => new Date(d).toISOString().slice(0, 10);
const pageOf = (q, def = 20) => ({
  page: Math.max(parseInt(q.page, 10) || 1, 1),
  limit: Math.min(Math.max(parseInt(q.limit, 10) || def, 1), 100),
});

const toDonorDto = (d) => ({
  id: d._id,
  name: d.name,
  bloodGroup: d.bloodGroup,
  phone: d.phone,
  address: d.address || "",
  lastDonatedAt: d.lastDonatedAt || null,
  nextEligibleAt: d.lastDonatedAt ? nextEligibleDate(d.lastDonatedAt) : null,
  // All the donor's donations, including the ones before records were kept here
  totalDonations: (d.totalDonations || 0) + (d.earlierDonations || 0),
  recordedDonations: d.totalDonations || 0,
  earlierDonations: d.earlierDonations || 0,
  createdAt: d.createdAt,
});

const ordinal = (n) => {
  const v = n % 100;
  return n + (v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
};

const toRecordDto = (r) => ({
  id: r._id,
  donorId: r.donor,
  name: r.name,
  bloodGroup: r.bloodGroup,
  donatedAt: r.donatedAt,
  place: r.place,
  hasPhoto: Boolean(r.hasPhoto),
  addedToStock: Boolean(r.batch),
  createdAt: r.createdAt,
});

// Donations are numbered in date order: the bank's oldest is #1 (so "the bank's 130th donation"),
// and each donor's own donations are numbered the same way.
const earlierThan = (r) => ({
  $or: [{ donatedAt: { $lt: r.donatedAt } }, { donatedAt: r.donatedAt, _id: { $lt: r._id } }],
});
// Numbers also count donations from before records were kept: the donor's (earlierDonations)
// and the bank's (earlierDonorDonations)
const withNumbers = async (records) => {
  const [donors, banks] = await Promise.all([
    BankDonor.find({ _id: { $in: [...new Set(records.map((r) => String(r.donor)))] } }).select("earlierDonations").lean(),
    BloodBank.find({ _id: { $in: [...new Set(records.map((r) => String(r.bloodBank)))] } }).select("earlierDonorDonations").lean(),
  ]);
  const earlier = new Map(donors.map((d) => [String(d._id), d.earlierDonations || 0]));
  const bankEarlier = new Map(banks.map((b) => [String(b._id), b.earlierDonorDonations || 0]));
  return Promise.all(
    records.map(async (r) => {
      const [bankBefore, donorBefore] = await Promise.all([
        BankDonation.countDocuments({ bloodBank: r.bloodBank, ...earlierThan(r) }),
        BankDonation.countDocuments({ donor: r.donor, ...earlierThan(r) }),
      ]);
      return {
        ...toRecordDto(r),
        number: bankBefore + 1 + (bankEarlier.get(String(r.bloodBank)) || 0),
        donorNumber: donorBefore + 1 + (earlier.get(String(r.donor)) || 0),
      };
    })
  );
};

// Staff typed the donor's donation number for a record (e.g. "this was their 43rd").
// `before` = records of this donor dated before it; the rest are counted as earlier donations.
const setDonorNumber = async (donor, donorNumber, before) => {
  const earlierDonations = donorNumber - before - 1;
  if (earlierDonations < 0) {
    throw new ApiError(
      400,
      `${donor.name} already has ${before} recorded donation${before === 1 ? "" : "s"} before this date, so this can't be earlier than their ${ordinal(before + 1)} donation`
    );
  }
  await BankDonor.updateOne({ _id: donor._id }, { $set: { earlierDonations } });
};

// Staff typed the bank's serial for a record (e.g. "#130"); later records follow on from it.
// `before` = the bank's records dated before it.
const setBankNumber = async (bankId, number, before) => {
  const earlierDonorDonations = number - before - 1;
  if (earlierDonorDonations < 0) {
    throw new ApiError(
      400,
      `Your bank already has ${before} recorded donation${before === 1 ? "" : "s"} before this date, so this can't be earlier than #${before + 1}`
    );
  }
  await BloodBank.updateOne({ _id: bankId }, { $set: { earlierDonorDonations } });
};

const bankEarlierCount = async (bankId) =>
  (await BloodBank.findById(bankId).select("earlierDonorDonations").lean())?.earlierDonorDonations || 0;

// The donor must be in THIS bank's list; anyone else (another bank's donor, an app user) is "not found"
const findOwnDonor = async (bankId, donorId) => {
  if (!mongoose.isValidObjectId(donorId)) throw new ApiError(404, "Donor not found in your blood bank's list");
  const donor = await BankDonor.findOne({ _id: donorId, bloodBank: bankId });
  if (!donor) throw new ApiError(404, "Donor not found in your blood bank's list");
  return donor;
};

const findOwnRecord = async (bankId, recordId, extra = "") => {
  const rec = await BankDonation.findOne({ _id: recordId, bloodBank: bankId }).select(extra);
  if (!rec) throw new ApiError(404, "Donation record not found");
  return rec;
};

// Keep the donor's last date and count in step with their records
const syncDonor = async (donorId) => {
  const [latest, total] = await Promise.all([
    BankDonation.findOne({ donor: donorId }).sort({ donatedAt: -1 }).select("donatedAt").lean(),
    BankDonation.countDocuments({ donor: donorId }),
  ]);
  const update = { $set: { totalDonations: total } };
  if (latest) update.$set.lastDonatedAt = latest.donatedAt;
  else update.$unset = { lastDonatedAt: 1 };
  await BankDonor.updateOne({ _id: donorId }, update);
};

const duplicatePhone = (err) => {
  if (err?.code === 11000) throw new ApiError(409, "A donor with this phone number is already in your list");
  throw err;
};

// ---------- Donor list ----------

// GET /api/banks/:id/donors?q=&bloodGroup=&page=
export const listBankDonors = asyncHandler(async (req, res) => {
  const { page, limit } = pageOf(req.query, 20);
  const filter = { bloodBank: req.params.id };
  if (req.query.bloodGroup) filter.bloodGroup = normalizeBloodGroup(req.query.bloodGroup);
  const q = req.query.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    filter.$or = [{ name: new RegExp(escapeRegex(q), "i") }, { address: new RegExp(escapeRegex(q), "i") }];
    if (digits.length >= 3) filter.$or.push({ phone: new RegExp(escapeRegex(digits.replace(/^(880|0)/, ""))) });
  }

  const [donors, total] = await Promise.all([
    BankDonor.find(filter).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    BankDonor.countDocuments(filter),
  ]);
  res.json({ success: true, page, limit, total, pages: Math.ceil(total / limit), donors: donors.map(toDonorDto) });
});

// POST /api/banks/:id/donors   { name, bloodGroup, phone, address? }
export const addBankDonor = asyncHandler(async (req, res) => {
  const donor = await BankDonor.create({
    bloodBank: req.params.id,
    name: req.body.name.trim(),
    bloodGroup: normalizeBloodGroup(req.body.bloodGroup),
    phone: normalizePhone(req.body.phone),
    address: req.body.address?.trim() || undefined,
    addedBy: req.user._id,
  }).catch(duplicatePhone);
  res.status(201).json({ success: true, donor: toDonorDto(donor) });
});

// PATCH /api/banks/:id/donors/:donorId   Past records keep the name and group they were recorded with
export const updateBankDonor = asyncHandler(async (req, res) => {
  const donor = await findOwnDonor(req.params.id, req.params.donorId);
  if (req.body.name !== undefined) donor.name = req.body.name.trim();
  if (req.body.bloodGroup !== undefined) donor.bloodGroup = normalizeBloodGroup(req.body.bloodGroup);
  if (req.body.phone !== undefined) donor.phone = normalizePhone(req.body.phone);
  if (req.body.address !== undefined) donor.address = req.body.address?.trim() || undefined;
  await donor.save().catch(duplicatePhone);
  res.json({ success: true, donor: toDonorDto(donor) });
});

// DELETE /api/banks/:id/donors/:donorId   Removes the donor and their donation records
export const removeBankDonor = asyncHandler(async (req, res) => {
  const donor = await findOwnDonor(req.params.id, req.params.donorId);
  const { deletedCount } = await BankDonation.deleteMany({ donor: donor._id, bloodBank: req.params.id });
  await donor.deleteOne();
  res.json({ success: true, message: "Donor removed", recordsRemoved: deletedCount });
});

// ---------- Donation records ----------

// Donors need a rest between donations, on both sides of a backdated record
const checkRestGap = async (donor, donatedAt, exceptId) => {
  const gapMs = nextEligibleDate(donatedAt) - donatedAt;
  const clash = await BankDonation.findOne({
    donor: donor._id,
    ...(exceptId && { _id: { $ne: exceptId } }),
    donatedAt: { $gt: new Date(donatedAt.getTime() - gapMs), $lt: new Date(donatedAt.getTime() + gapMs) },
  }).select("donatedAt").lean();
  if (clash) {
    throw new ApiError(
      409,
      `${donor.name} already has a donation on ${fmtDate(clash.donatedAt)}. Donors need ${Math.round(gapMs / 86400000)} days between donations.`
    );
  }
};

// GET /api/banks/:id/donor-donations?donor=&page=
export const listBankDonorDonations = asyncHandler(async (req, res) => {
  const { page, limit } = pageOf(req.query, 20);
  const filter = { bloodBank: req.params.id };
  if (req.query.donor) filter.donor = (await findOwnDonor(req.params.id, req.query.donor))._id;

  const [records, total] = await Promise.all([
    BankDonation.find(filter).sort({ donatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    BankDonation.countDocuments(filter),
  ]);
  const bankRecorded = filter.donor ? await BankDonation.countDocuments({ bloodBank: req.params.id }) : total;
  const bankEarlier = await bankEarlierCount(req.params.id);
  res.json({ success: true, page, limit, total, bankTotal: bankRecorded + bankEarlier, bankRecorded, bankEarlier, pages: Math.ceil(total / limit), records: await withNumbers(records) });
});

// POST /api/banks/:id/donor-donations   { donor, donatedAt, place, addToStock, donorNumber?, number? }
// number: the bank's serial for this one (e.g. 130 when it carries on from paper records)
// donorNumber: the donor's donation number for this one when staff know it (e.g. 43 from paper records)
// The picture, if any, is uploaded afterwards to .../photo.
export const recordBankDonorDonation = asyncHandler(async (req, res) => {
  const donor = await findOwnDonor(req.params.id, req.body.donor);
  const donatedAt = req.body.donatedAt ? new Date(req.body.donatedAt) : new Date();
  const addToStock = req.body.addToStock === true;

  await checkRestGap(donor, donatedAt);
  if (req.body.donorNumber) {
    const before = await BankDonation.countDocuments({ donor: donor._id, donatedAt: { $lt: donatedAt } });
    await setDonorNumber(donor, req.body.donorNumber, before);
  }
  if (req.body.number) {
    const before = await BankDonation.countDocuments({ bloodBank: req.params.id, donatedAt: { $lt: donatedAt } });
    await setBankNumber(req.params.id, req.body.number, before);
  }

  // Blood from an old donation (past history) has expired, so it is recorded without adding stock
  const expiresAt = defaultExpiry(donatedAt, "whole_blood");
  const stockSkipped = addToStock && expiresAt <= new Date();

  let place = req.body.place?.trim();
  if (!place) place = (await BloodBank.findById(req.params.id).select("name").lean())?.name || "Blood bank";

  const record = await BankDonation.create({
    bloodBank: req.params.id,
    donor: donor._id,
    name: donor.name,
    bloodGroup: donor.bloodGroup,
    donatedAt,
    place,
    recordedBy: req.user._id,
  });

  if (addToStock && !stockSkipped) {
    try {
      const batch = await InventoryBatch.create({
        bloodBank: req.params.id,
        bloodGroup: donor.bloodGroup,
        component: "whole_blood",
        units: 1,
        collectedAt: donatedAt,
        expiresAt,
        addedBy: req.user._id,
      });
      record.batch = batch._id;
      await record.save();
    } catch (err) {
      await record.deleteOne().catch(() => {});
      throw err;
    }
  }

  await syncDonor(donor._id);
  const [numbered] = await withNumbers([record]);
  res.status(201).json({ success: true, record: numbered, stockSkipped });
});

// PATCH /api/banks/:id/donor-donations/:recordId   { donatedAt, place, donorNumber, number }   Correct a past record
export const updateBankDonorDonation = asyncHandler(async (req, res) => {
  const rec = await findOwnRecord(req.params.id, req.params.recordId);
  if (req.body.donatedAt !== undefined) {
    const donatedAt = new Date(req.body.donatedAt);
    if (donatedAt.getTime() !== rec.donatedAt.getTime()) {
      const donor = await BankDonor.findById(rec.donor).select("name").lean();
      await checkRestGap({ _id: rec.donor, name: donor?.name || rec.name }, donatedAt, rec._id);
      rec.donatedAt = donatedAt;
      // Stock added with this record follows the corrected date (unless it was already used)
      if (rec.batch) {
        await InventoryBatch.updateOne(
          { _id: rec.batch, bloodBank: req.params.id, status: { $in: ["available", "reserved"] } },
          { $set: { collectedAt: donatedAt, expiresAt: defaultExpiry(donatedAt, "whole_blood") } }
        );
      }
    }
  }
  if (req.body.place !== undefined) rec.place = req.body.place.trim() || rec.place;
  if (req.body.donorNumber) {
    const donor = await BankDonor.findById(rec.donor).select("name").lean();
    const before = await BankDonation.countDocuments({ donor: rec.donor, _id: { $ne: rec._id }, ...earlierThan(rec) });
    await setDonorNumber({ _id: rec.donor, name: donor?.name || rec.name }, req.body.donorNumber, before);
  }
  if (req.body.number) {
    const before = await BankDonation.countDocuments({ bloodBank: req.params.id, _id: { $ne: rec._id }, ...earlierThan(rec) });
    await setBankNumber(req.params.id, req.body.number, before);
  }
  await rec.save();
  await syncDonor(rec.donor);
  const [numbered] = await withNumbers([rec]);
  res.json({ success: true, record: numbered });
});

// DELETE /api/banks/:id/donor-donations/:recordId
// Stock added with the record is taken back too, unless it has already been issued or changed.
export const removeBankDonorDonation = asyncHandler(async (req, res) => {
  const rec = await findOwnRecord(req.params.id, req.params.recordId);
  let stockRemoved = false;
  if (rec.batch) {
    const r = await InventoryBatch.deleteOne({ _id: rec.batch, bloodBank: req.params.id, status: "available", units: 1 });
    stockRemoved = r.deletedCount === 1;
  }
  await rec.deleteOne();
  await syncDonor(rec.donor);
  res.json({ success: true, message: "Donation record removed", stockRemoved });
});

// Trust the file's first bytes, not the Content-Type header the browser claims
const sniff = (buf) => {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
};

// PUT /api/banks/:id/donor-donations/:recordId/photo   Body: the image bytes
export const uploadBankDonationPhoto = asyncHandler(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new ApiError(400, "Choose a JPG, PNG or WebP picture");
  const type = sniff(buf);
  if (!type) throw new ApiError(400, "That file is not a JPG, PNG or WebP picture");

  const rec = await findOwnRecord(req.params.id, req.params.recordId);
  rec.photo = { data: buf, contentType: type };
  rec.hasPhoto = true;
  await rec.save();
  res.json({ success: true, record: toRecordDto(rec) });
});

// DELETE /api/banks/:id/donor-donations/:recordId/photo
export const removeBankDonationPhoto = asyncHandler(async (req, res) => {
  const rec = await findOwnRecord(req.params.id, req.params.recordId);
  await BankDonation.updateOne({ _id: rec._id }, { $unset: { photo: 1 }, $set: { hasPhoto: false } });
  res.json({ success: true, record: toRecordDto({ ...rec.toObject(), hasPhoto: false }) });
});

// GET /api/banks/:id/donor-donations/:recordId/photo   Staff only, so never cached publicly
export const getBankDonationPhoto = asyncHandler(async (req, res) => {
  const rec = await findOwnRecord(req.params.id, req.params.recordId, "+photo");
  if (!rec.photo?.data) throw new ApiError(404, "No picture");
  res.set({ "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
  res.type(rec.photo.contentType).send(rec.photo.data);
});
