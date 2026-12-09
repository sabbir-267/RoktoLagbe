import { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import {
  fundSummary, reportDonation, myFundDonations, listFundDonations, reviewFundDonation,
} from "../controllers/fundController.js";
import { protect, authorize, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { FUND_METHODS, FUND_PURPOSES, FUND_STATUSES, FUND_MIN, FUND_MAX } from "../models/FundDonation.js";
import { normalizePhone } from "../utils/phone.js";

const router = Router();

const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.FUND_REPORT_LIMIT) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req) => (req.user ? `user:${req.user._id}` : `ip:${ipKeyGenerator(req.ip || "")}`),
  message: { success: false, message: "You've reported several gifts recently. Please try again later." },
});

const optionalText = (field, max, label) =>
  body(field).optional({ values: "falsy" }).isString().withMessage(`${label} must be text`).bail()
    .trim().isLength({ max }).withMessage(`${label} must be at most ${max} characters`);

router.get("/summary", fundSummary);

router.post(
  "/donations",
  optionalAuth,
  reportLimiter,
  [
    optionalText("name", 80, "Name"),
    body("phone").optional({ values: "falsy" }).customSanitizer((v) => normalizePhone(v))
      .matches(/^01[3-9]\d{8}$/).withMessage("Enter a valid Bangladeshi mobile number"),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("Enter a valid email").normalizeEmail(),
    body("amount").isInt({ min: FUND_MIN, max: FUND_MAX }).withMessage(`Amount must be a whole number from ${FUND_MIN} to ${FUND_MAX} taka`).toInt(),
    body("method").isIn(FUND_METHODS).withMessage("Choose how you sent the money"),
    optionalText("senderAccount", 40, "Sender account"),
    body("transactionId").isString().withMessage("Enter the transaction ID").bail().trim()
      .matches(/^[A-Za-z0-9-]{6,40}$/).withMessage("Transaction ID should be 6-40 letters or numbers"),
    body("purpose").optional({ values: "falsy" }).isIn(FUND_PURPOSES).withMessage("Invalid purpose"),
    optionalText("message", 300, "Message"),
    body("anonymous").optional().isBoolean({ strict: true }).withMessage("anonymous must be true or false"),
  ],
  validate,
  reportDonation
);

router.get("/mine", protect, myFundDonations);

router.get(
  "/admin/donations",
  protect,
  authorize("admin"),
  [
    query("status").optional({ values: "falsy" }).isIn(FUND_STATUSES).withMessage("Invalid status"),
    query("q").optional().isString().isLength({ max: 100 }),
    query("page").optional().isInt({ min: 1 }),
  ],
  validate,
  listFundDonations
);
router.patch(
  "/admin/donations/:id",
  protect,
  authorize("admin"),
  [
    param("id").isMongoId().withMessage("Invalid id"),
    body("status").isIn(FUND_STATUSES).withMessage("Invalid status"),
    optionalText("adminNote", 300, "Note"),
  ],
  validate,
  reviewFundDonation
);

export default router;
