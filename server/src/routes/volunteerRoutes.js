import { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { applyToVolunteer, listVolunteers, updateVolunteer } from "../controllers/volunteerController.js";
import { protect, authorize, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  VOLUNTEER_INTERESTS, VOLUNTEER_AVAILABILITY, VOLUNTEER_OCCUPATIONS, VOLUNTEER_STATUSES,
} from "../models/VolunteerApplication.js";
import { BLOOD_GROUPS } from "../utils/bloodGroup.js";
import { normalizePhone } from "../utils/phone.js";

const router = Router();

const applyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.VOLUNTEER_LIMIT) || 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req) => (req.user ? `user:${req.user._id}` : `ip:${ipKeyGenerator(req.ip || "")}`),
  message: { success: false, message: "You've sent several applications recently. Please try again later." },
});

const text = (field, min, max, label) =>
  body(field).isString().withMessage(`${label} must be text`).bail().trim()
    .isLength({ min, max }).withMessage(min > 1 ? `${label} must be ${min}-${max} characters` : `Enter your ${label.toLowerCase()}`);
const optionalText = (field, max, label) =>
  body(field).optional({ values: "falsy" }).isString().withMessage(`${label} must be text`).bail()
    .trim().isLength({ max }).withMessage(`${label} must be at most ${max} characters`);

router.post(
  "/",
  optionalAuth,
  applyLimiter,
  [
    text("name", 2, 80, "Name"),
    body("phone").customSanitizer((v) => normalizePhone(v)).matches(/^01[3-9]\d{8}$/).withMessage("Enter a valid Bangladeshi mobile number"),
    body("email").optional({ values: "falsy" }).isEmail().withMessage("Enter a valid email").normalizeEmail({ gmail_remove_dots: false }),
    body("gender").optional({ values: "falsy" }).isIn(["male", "female", "other"]).withMessage("Invalid gender"),
    body("age").optional({ values: "falsy" }).isInt({ min: 14, max: 90 }).withMessage("Age must be 14-90").toInt(),
    body("bloodGroup").optional({ values: "falsy" }).isIn(BLOOD_GROUPS).withMessage("Invalid blood group"),
    text("district", 2, 60, "District"),
    optionalText("area", 120, "Area"),
    body("occupation").isIn(VOLUNTEER_OCCUPATIONS).withMessage("Choose your occupation"),
    optionalText("institution", 120, "Institution"),
    body("interests").isArray({ min: 1, max: VOLUNTEER_INTERESTS.length }).withMessage("Choose at least one way you'd like to help"),
    body("interests.*").isIn(VOLUNTEER_INTERESTS).withMessage("Invalid choice"),
    body("availability").isIn(VOLUNTEER_AVAILABILITY).withMessage("Choose when you're available"),
    text("motivation", 20, 1000, "Why you want to volunteer"),
    optionalText("experience", 600, "Experience"),
  ],
  validate,
  applyToVolunteer
);

router.get(
  "/",
  protect,
  authorize("admin"),
  [
    query("status").optional({ values: "falsy" }).isIn(VOLUNTEER_STATUSES),
    query("q").optional().isString().isLength({ max: 100 }),
    query("page").optional().isInt({ min: 1 }),
  ],
  validate,
  listVolunteers
);
router.patch(
  "/:id",
  protect,
  authorize("admin"),
  [param("id").isMongoId().withMessage("Invalid id"), body("status").isIn(VOLUNTEER_STATUSES).withMessage("Invalid status")],
  validate,
  updateVolunteer
);

export default router;
