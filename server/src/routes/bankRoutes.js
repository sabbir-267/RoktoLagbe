import express, { Router } from "express";
import { body, param, query } from "express-validator";
import {
  createBank, listBanks, getBank, updateBank, listStaff, assignStaff, removeStaff, applyForBank, getMyBank,
} from "../controllers/bankController.js";
import {
  getStock, addBatch, listBatches, issueUnits, setBatchStatus,
} from "../controllers/inventoryController.js";
import {
  listBankDonors, addBankDonor, updateBankDonor, removeBankDonor,
  listBankDonorDonations, recordBankDonorDonation, updateBankDonorDonation, removeBankDonorDonation,
  uploadBankDonationPhoto, removeBankDonationPhoto, getBankDonationPhoto, DONATION_PHOTO_MAX_BYTES,
} from "../controllers/bankDonorController.js";
import { protect, optionalAuth, authorize, requirePhone } from "../middleware/auth.js";
import { requireBankAccess, requireVerifiedBankStaff, requireOwnBankStaff } from "../middleware/bankAccess.js";
import { validate } from "../middleware/validate.js";
import { BLOOD_GROUPS, normalizeBloodGroup } from "../utils/bloodGroup.js";
import { COMPONENTS } from "../utils/shelfLife.js";
import { normalizePhone } from "../utils/phone.js";

const router = Router();

const PHONE_RE = /^\+?[\d\s-]{6,20}$/; // banks may use landlines
const isBloodGroup = (v) => BLOOD_GROUPS.includes(normalizeBloodGroup(v));

// id params are validated BEFORE access checks
const checkId = [param("id").isMongoId().withMessage("Invalid blood bank id"), validate];
const batchIdRule = param("batchId").isMongoId().withMessage("Invalid batch id");
const userIdRule = param("userId").isMongoId().withMessage("Invalid user id");

const bankFields = (isCreate) => {
  const opt = (chain) => (isCreate ? chain : chain.optional());
  return [
    opt(body("name")).trim().isLength({ min: 2, max: 120 }).withMessage("Name must be 2-120 characters"),
    opt(body("phone")).custom((v) => PHONE_RE.test(String(v))).withMessage("Enter a valid phone number"),
    opt(body("district"))
  .isString().withMessage("District is required").bail()
  .trim().notEmpty().withMessage("District is required").bail()
  .isLength({ max: 80 }).withMessage("District is too long"),

    body("licenseNo").optional({ values: "falsy" }).isString().trim().isLength({ max: 60 }).withMessage("License number is too long"),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("Invalid email address"),
    ...["division", "address", "openingHours"].map((f) =>
      body(f).optional({ values: "falsy" }).isString().trim().isLength({ max: 200 }).withMessage(`${f} is too long`)
    ),
    body("is24Hours").optional().isBoolean().withMessage("is24Hours must be true or false"),
    body("latitude").optional().isFloat({ min: -90, max: 90 }).withMessage("Invalid latitude"),
    body("longitude").optional().isFloat({ min: -180, max: 180 }).withMessage("Invalid longitude"),
  ];
};

const listRules = [
  ...["district", "division", "q"].map((f) =>
    query(f).optional().isString().withMessage(`${f} must be text`).bail().isLength({ max: 80 })
  ),
  query("is24Hours").optional().isIn(["true", "false"]),
  query("hasBloodGroup").optional().isString().bail().custom(isBloodGroup).withMessage("Invalid blood group"),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 50 }),
];

const batchRules = [
  body("bloodGroup").custom(isBloodGroup).withMessage("Invalid blood group"),
  body("component").optional().isIn(COMPONENTS).withMessage(`Component must be one of: ${COMPONENTS.join(", ")}`),
  body("units").isInt({ min: 1, max: 1000 }).withMessage("Units must be a whole number between 1 and 1000"),
  body("collectedAt")
    .optional({ values: "falsy" })
    .isISO8601().withMessage("Invalid collection date").bail()
    .custom((v) => new Date(v) <= new Date()).withMessage("Collection date cannot be in the future"),
  body("expiresAt").optional({ values: "falsy" }).isISO8601().withMessage("Invalid expiry date"),
];

const inventoryListRules = [
  query("status").optional().isIn(["available", "reserved", "expired", "used"]),
  query("bloodGroup").optional().isString().bail().custom(isBloodGroup).withMessage("Invalid blood group"),
  query("component").optional().isIn(COMPONENTS),
  query("expiringInDays").optional().isInt({ min: 1, max: 365 }),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 100 }),
];

const staffRules = [
  body("phone")
    .custom((v) => /^01[3-9]\d{8}$/.test(normalizePhone(v)))
    .withMessage("Enter a valid Bangladeshi mobile number"),
];

const mobileRule = (chain) =>
  chain
    .isString().withMessage("Phone number is required").bail()
    .custom((v) => /^01[3-9]\d{8}$/.test(normalizePhone(v)))
    .withMessage("Enter a valid Bangladeshi mobile number");

const donorFields = (isCreate) => {
  const opt = (chain) => (isCreate ? chain : chain.optional());
  return [
    opt(body("name")).isString().withMessage("Name is required").bail()
      .trim().isLength({ min: 2, max: 80 }).withMessage("Name must be 2-80 characters"),
    opt(body("bloodGroup")).custom(isBloodGroup).withMessage("Invalid blood group"),
    mobileRule(opt(body("phone"))),
    body("address").optional({ values: "null" }).isString().withMessage("Address must be text").bail()
      .trim().isLength({ max: 200 }).withMessage("Address must be at most 200 characters"),
  ];
};

const donorIdRule = param("donorId").isMongoId().withMessage("Invalid donor id");
const recordIdRule = param("recordId").isMongoId().withMessage("Invalid record id");

const donorListRules = [
  query("q").optional().isString().bail().isLength({ max: 80 }),
  query("bloodGroup").optional().isString().bail().custom(isBloodGroup).withMessage("Invalid blood group"),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 100 }),
];

const dateRule = (chain) =>
  chain
    .isISO8601().withMessage("Enter the date of donation").bail()
    // A plain date ("2026-12-08") is midnight UTC, which is still "today" in Bangladesh (UTC+6)
    // for the first hours of the day, so allow up to a day of time-zone slack
    .custom((v) => new Date(v).getTime() <= Date.now() + 24 * 60 * 60 * 1000)
    .withMessage("Donation date cannot be in the future");
const placeRule = () =>
  body("place").optional({ values: "falsy" }).isString().bail().trim()
    .isLength({ max: 160 }).withMessage("Place is too long");
const donorNumberRule = () =>
  body("donorNumber").optional({ values: "falsy" })
    .isInt({ min: 1, max: 1000 }).withMessage("Donation number must be a whole number from 1 to 1000").toInt();
const bankNumberRule = () =>
  body("number").optional({ values: "falsy" })
    .isInt({ min: 1, max: 1000000 }).withMessage("Serial number must be a whole number from 1 to 1000000").toInt();

const recordRules = [
  body("donor").isMongoId().withMessage("Choose a donor from your list"),
  dateRule(body("donatedAt").exists().withMessage("Enter the date of donation").bail()),
  placeRule(),
  donorNumberRule(),
  bankNumberRule(),
  body("addToStock").optional().isBoolean().withMessage("addToStock must be true or false").toBoolean(),
];

const recordListRules = [
  query("donor").optional().isMongoId().withMessage("Invalid donor id"),
  query("page").optional().isInt({ min: 1 }),
  query("limit").optional().isInt({ min: 1, max: 100 }),
];

const photoBody = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: DONATION_PHOTO_MAX_BYTES });

// Banks
router.get("/", optionalAuth, listRules, validate, listBanks);
// Static paths must come before "/:id"
router.post("/apply", protect, requirePhone, bankFields(true), validate, applyForBank);
router.get("/mine", protect, getMyBank);
router.post("/", protect, authorize("admin"), bankFields(true), validate, createBank);
router.get("/:id", optionalAuth, ...checkId, getBank);
router.patch("/:id", protect, ...checkId, requireBankAccess, bankFields(false), validate, updateBank);

// Staff
router.get("/:id/staff", protect, ...checkId, requireBankAccess, listStaff);
router.post("/:id/staff", protect, authorize("admin"), ...checkId, staffRules, validate, assignStaff);
router.delete("/:id/staff/:userId", protect, authorize("admin"), ...checkId, userIdRule, validate, removeStaff);

// Inventory
router.get("/:id/stock", optionalAuth, ...checkId, getStock);
router.get("/:id/inventory", protect, ...checkId, requireBankAccess, inventoryListRules, validate, listBatches);
router.post("/:id/inventory", protect, ...checkId, requireVerifiedBankStaff, batchRules, validate, addBatch);
router.post(
  "/:id/inventory/:batchId/issue",
  protect, ...checkId, requireVerifiedBankStaff, batchIdRule,
  body("units").isInt({ min: 1, max: 1000 }).withMessage("Units must be a whole number"),
  validate,
  issueUnits
);
router.patch(
  "/:id/inventory/:batchId",
  protect, ...checkId, requireVerifiedBankStaff, batchIdRule,
  body("status").isIn(["available", "reserved", "expired"]).withMessage("Status must be available, reserved, or expired"),
  validate,
  setBatchStatus
);

// The bank's own donor list and their donation records: only this bank's staff (not admins, not the public)
const own = [protect, ...checkId, requireOwnBankStaff];
router.get("/:id/donors", ...own, donorListRules, validate, listBankDonors);
router.post("/:id/donors", ...own, donorFields(true), validate, addBankDonor);
router.patch("/:id/donors/:donorId", ...own, donorIdRule, donorFields(false), validate, updateBankDonor);
router.delete("/:id/donors/:donorId", ...own, donorIdRule, validate, removeBankDonor);

router.get("/:id/donor-donations", ...own, recordListRules, validate, listBankDonorDonations);
router.post("/:id/donor-donations", ...own, recordRules, validate, recordBankDonorDonation);
router.patch(
  "/:id/donor-donations/:recordId",
  ...own, recordIdRule, dateRule(body("donatedAt").optional()), placeRule(), donorNumberRule(), bankNumberRule(), validate, updateBankDonorDonation
);
router.delete("/:id/donor-donations/:recordId", ...own, recordIdRule, validate, removeBankDonorDonation);
router.get("/:id/donor-donations/:recordId/photo", ...own, recordIdRule, validate, getBankDonationPhoto);
router.put("/:id/donor-donations/:recordId/photo", ...own, recordIdRule, validate, photoBody, uploadBankDonationPhoto);
router.delete("/:id/donor-donations/:recordId/photo", ...own, recordIdRule, validate, removeBankDonationPhoto);

export default router;