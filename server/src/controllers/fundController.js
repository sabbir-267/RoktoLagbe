import FundDonation, { makeFundReference } from "../models/FundDonation.js";
import Notification from "../models/Notification.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizePhone } from "../utils/phone.js";
import { emitToUser } from "../services/socket.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const taka = (n) => `৳${Number(n).toLocaleString("en-IN")}`;

const toMineDto = (d) => ({
  id: d._id,
  reference: d.reference,
  amount: d.amount,
  method: d.method,
  transactionId: d.transactionId,
  purpose: d.purpose,
  anonymous: d.anonymous,
  status: d.status,
  createdAt: d.createdAt,
  reviewedAt: d.reviewedAt,
});

const toAdminDto = (d) => ({
  ...toMineDto(d),
  name: d.name,
  phone: d.phone,
  email: d.email,
  senderAccount: d.senderAccount,
  message: d.message,
  adminNote: d.adminNote,
  donor: d.donor?._id ? { id: d.donor._id, name: d.donor.name } : d.donor || null,
  reviewedBy: d.reviewedBy?.name || null,
});

// GET /api/fund/summary   Public. No money amounts: those are for admins only.
// Top supporters are ranked by what they've given (confirmed gifts), but only names and pictures
// are shown. Gifts marked anonymous are left out of the names.
export const fundSummary = asyncHandler(async (req, res) => {
  const confirmed = { status: "confirmed" };
  const [counts] = await FundDonation.aggregate([
    { $match: confirmed },
    { $group: { _id: null, gifts: { $sum: 1 }, donors: { $addToSet: { $ifNull: ["$donor", { $ifNull: ["$phone", "$name"] }] } } } },
  ]);
  const top = await FundDonation.aggregate([
    { $match: { ...confirmed, anonymous: { $ne: true } } },
    {
      $group: {
        _id: { $ifNull: ["$donor", { $ifNull: ["$phone", "$name"] }] },
        donor: { $first: "$donor" },
        name: { $last: "$name" },
        total: { $sum: "$amount" },
        first: { $min: "$createdAt" },
      },
    },
    { $sort: { total: -1, first: 1 } },
    { $limit: 10 },
    { $lookup: { from: "users", localField: "donor", foreignField: "_id", as: "user", pipeline: [{ $project: { name: 1, avatar: 1 } }] } },
  ]);
  res.json({
    success: true,
    gifts: counts?.gifts || 0,
    supporters: counts?.donors?.length || 0,
    top: top.map((t) => ({ name: t.user[0]?.name || t.name, avatar: t.user[0]?.avatar || null })),
  });
});

// POST /api/fund/donations   Guests and members report a gift they've sent
export const reportDonation = asyncHandler(async (req, res) => {
  const b = req.body;
  const doc = {
    donor: req.user?._id,
    name: b.name?.trim() || req.user?.name,
    phone: b.phone ? normalizePhone(b.phone) : req.user?.phone,
    email: b.email?.trim() || req.user?.email || undefined,
    anonymous: b.anonymous === true,
    amount: b.amount,
    method: b.method,
    senderAccount: b.senderAccount?.trim() || undefined,
    transactionId: b.transactionId.trim(),
    purpose: b.purpose || "where_needed",
    message: b.message?.trim() || undefined,
  };
  if (!doc.name) throw new ApiError(400, "Please enter your name");
  if (!req.user && !doc.phone && !doc.email) throw new ApiError(400, "Enter a phone number or email so we can thank you");

  let saved;
  for (let i = 0; i < 3 && !saved; i++) {
    try {
      saved = await FundDonation.create({ ...doc, reference: makeFundReference() });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      if (err.keyPattern?.transactionId) {
        throw new ApiError(409, "This transaction ID has already been reported. If you think that's a mistake, contact us.");
      }
    }
  }
  if (!saved) throw new ApiError(500, "Please try again");
  res.status(201).json({ success: true, donation: toMineDto(saved) });
});

// GET /api/fund/mine
export const myFundDonations = asyncHandler(async (req, res) => {
  const rows = await FundDonation.find({ donor: req.user._id }).sort({ createdAt: -1 }).limit(50).lean();
  const confirmedTotal = rows.filter((d) => d.status === "confirmed").reduce((s, d) => s + d.amount, 0);
  res.json({ success: true, donations: rows.map(toMineDto), confirmedTotal });
});

// GET /api/fund/admin/donations?status=&q=&page=
export const listFundDonations = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = 20;
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const q = req.query.q?.trim();
  if (q) {
    const re = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ reference: re }, { transactionId: re }, { name: re }, { phone: re }, { senderAccount: re }];
  }
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const [rows, total, pendingCount, [money]] = await Promise.all([
    FundDonation.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate("donor", "name").populate("reviewedBy", "name").lean(),
    FundDonation.countDocuments(filter),
    FundDonation.countDocuments({ status: "pending" }),
    // Money totals: admins only
    FundDonation.aggregate([
      { $match: { status: { $in: ["confirmed", "pending"] } } },
      {
        $group: {
          _id: null,
          raised: { $sum: { $cond: [{ $eq: ["$status", "confirmed"] }, "$amount", 0] } },
          thisMonth: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "confirmed"] }, { $gte: ["$createdAt", monthStart] }] }, "$amount", 0] } },
          waiting: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, "$amount", 0] } },
        },
      },
    ]),
  ]);
  res.json({
    success: true,
    donations: rows.map(toAdminDto),
    total,
    page,
    pages: Math.max(Math.ceil(total / limit), 1),
    pendingCount,
    totals: { raised: money?.raised || 0, thisMonth: money?.thisMonth || 0, waiting: money?.waiting || 0 },
  });
});

// PATCH /api/fund/admin/donations/:id   { status: "confirmed" | "rejected" | "pending", adminNote? }
export const reviewFundDonation = asyncHandler(async (req, res) => {
  const d = await FundDonation.findById(req.params.id);
  if (!d) throw new ApiError(404, "Donation not found");
  const was = d.status;
  d.status = req.body.status;
  if (req.body.adminNote !== undefined) d.adminNote = req.body.adminNote?.trim() || undefined;
  d.reviewedBy = req.user._id;
  d.reviewedAt = new Date();
  await d.save();

  // Thank the donor when the gift is confirmed (or tell them why it couldn't be found)
  if (d.donor && was !== d.status && d.status !== "pending") {
    const confirmed = d.status === "confirmed";
    const n = await Notification.create({
      user: d.donor,
      type: "system",
      title: confirmed ? `Thank you! Your ${taka(d.amount)} gift to the Lifeline Fund is confirmed` : `We couldn't confirm your Lifeline Fund gift ${d.reference}`,
      message: confirmed
        ? "Your kindness keeps blood reaching people who need it. Thank you for standing with them."
        : d.adminNote || "We couldn't find this transaction. Please check the transaction ID or contact Rokto Lagbe Support.",
      link: "/lifeline-fund",
    });
    emitToUser(d.donor, "notification:new", { type: "system", link: "/lifeline-fund", notificationId: n._id });
  }
  await d.populate([{ path: "donor", select: "name" }, { path: "reviewedBy", select: "name" }]);
  res.json({ success: true, donation: toAdminDto(d) });
});
