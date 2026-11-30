import { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit from "express-rate-limit";
import {
  createRide, myRides, riderRides, getRide, acceptRide, declineRide, pickedUpRide, completeRide, cancelRide,
} from "../controllers/rideController.js";
import { protect } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();
router.use(protect);

// Runs after protect, so it counts per account; a rejected request doesn't use up the quota
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.RIDE_CREATE_LIMIT) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user._id),
  skipFailedRequests: true,
  message: { success: false, message: "You've sent several ride requests. Please try again later." },
});

const idRule = param("id").isMongoId().withMessage("Invalid id");

router.post(
  "/",
  createLimiter,
  [
    body("requestId").isMongoId().withMessage("requestId is required"),
    body("riderId").isMongoId().withMessage("Choose a rider"),
    body("pickup").isObject().withMessage("Pickup is required"),
    body("pickup.address")
      .isString().withMessage("Pickup address is required").bail()
      .trim()
      .isLength({ min: 2, max: 200 }).withMessage("Pickup address must be 2-200 characters"),
    body("pickup.lat").optional({ values: "null" }).isFloat({ min: -90, max: 90 }).withMessage("Invalid pickup latitude"),
    body("pickup.lng").optional({ values: "null" }).isFloat({ min: -180, max: 180 }).withMessage("Invalid pickup longitude"),
    body("pickup").custom((p) => {
      const lat = p?.lat !== undefined && p?.lat !== null;
      const lng = p?.lng !== undefined && p?.lng !== null;
      return lat === lng;
    }).withMessage("Send both pickup lat and lng, or neither"),
    body("pickupAt").optional({ values: "falsy" }).isISO8601().withMessage("pickupAt must be a date and time"),
    body("note")
      .optional({ values: "null" })
      .isString().withMessage("Note must be text").bail()
      .trim()
      .isLength({ max: 300 }).withMessage("Note must be at most 300 characters"),
  ],
  validate,
  createRide
);

router.get("/mine", [query("requestId").optional().isMongoId().withMessage("Invalid requestId")], validate, myRides);
router.get("/rider", riderRides);
router.get("/:id", [idRule], validate, getRide);
router.post("/:id/accept", [idRule], validate, acceptRide);
router.post("/:id/decline", [idRule], validate, declineRide);
router.post("/:id/picked-up", [idRule], validate, pickedUpRide);
router.post("/:id/complete", [idRule], validate, completeRide);
router.post(
  "/:id/cancel",
  [
    idRule,
    body("reason")
      .optional({ values: "null" })
      .isString().withMessage("Reason must be text").bail()
      .trim()
      .isLength({ max: 200 }).withMessage("Reason must be at most 200 characters"),
  ],
  validate,
  cancelRide
);

export default router;
