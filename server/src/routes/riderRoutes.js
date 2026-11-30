import { Router } from "express";
import { body, query } from "express-validator";
import {
  applyRider, myRiderProfile, updateMyRiderProfile, setAvailability, availableRiders,
} from "../controllers/riderController.js";
import { protect, requirePhone } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  VEHICLE_TYPES, VEHICLE_NUMBER_PATTERN, LICENSE_PATTERN,
} from "../models/RiderProfile.js";
import { canonicalDistrict } from "../utils/districts.js";

const router = Router();
router.use(protect);

const districtRule = (optional) => {
  const chain = body("district");
  return (optional ? chain.optional() : chain)
    .isString().withMessage("District is required").bail()
    .trim()
    .notEmpty().withMessage("District is required").bail()
    .custom((v) => !!canonicalDistrict(v)).withMessage("Choose a valid district");
};

const vehicleNumberRule = body("vehicleNumber")
  .optional({ values: "null" })
  .isString().withMessage("Vehicle number must be text").bail()
  .trim()
  .custom((v) => v === "" || (v.length >= 2 && v.length <= 20)).withMessage("Vehicle number must be 2-20 characters").bail()
  .custom((v) => v === "" || VEHICLE_NUMBER_PATTERN.test(v)).withMessage("Vehicle number may only contain letters, digits, spaces, - and /");

const licenseRule = body("licenseNo")
  .optional({ values: "null" })
  .isString().withMessage("Licence number must be text").bail()
  .trim()
  .custom((v) => v === "" || (v.length >= 3 && v.length <= 30)).withMessage("Licence number must be 3-30 characters").bail()
  .custom((v) => v === "" || LICENSE_PATTERN.test(v)).withMessage("Licence number may only contain letters, digits, spaces, - and /");

const areaRule = body("area")
  .optional({ values: "null" })
  .isString().withMessage("Area must be text").bail()
  .trim()
  .isLength({ max: 80 }).withMessage("Area must be at most 80 characters");

const coordRules = [
  body("latitude").optional({ values: "null" }).isFloat({ min: -90, max: 90 }).withMessage("Invalid latitude").toFloat(),
  body("longitude").optional({ values: "null" }).isFloat({ min: -180, max: 180 }).withMessage("Invalid longitude").toFloat(),
  body().custom((b) => {
    const lat = b.latitude !== undefined && b.latitude !== null;
    const lng = b.longitude !== undefined && b.longitude !== null;
    return lat === lng;
  }).withMessage("Send both latitude and longitude, or neither"),
];

const radiusRule = body("serviceRadiusKm").optional({ values: "null" }).isInt({ min: 1, max: 50 }).withMessage("Service radius must be 1-50 km").toInt();
const seatsRule = body("seats").optional({ values: "null" }).isInt({ min: 1, max: 4 }).withMessage("Seats must be 1-4").toInt();

router.post(
  "/apply",
  requirePhone,
  [
    body("vehicleType").isIn(VEHICLE_TYPES).withMessage("Choose a vehicle type"),
    vehicleNumberRule,
    licenseRule,
    districtRule(false),
    areaRule,
    ...coordRules,
    radiusRule,
    seatsRule,
  ],
  validate,
  applyRider
);

router.get("/me", myRiderProfile);

router.patch(
  "/me",
  [
    areaRule,
    districtRule(true),
    ...coordRules,
    body("clearLocation").optional().isBoolean({ strict: true }).withMessage("clearLocation must be true or false"),
    radiusRule,
    seatsRule,
    vehicleNumberRule,
    body()
      .custom((b) =>
        ["area", "district", "latitude", "longitude", "clearLocation", "serviceRadiusKm", "seats", "vehicleNumber"].some((k) => b[k] !== undefined)
      )
      .withMessage("Nothing to update"),
  ],
  validate,
  updateMyRiderProfile
);

router.put(
  "/me/availability",
  [
    body("isAvailable").isBoolean({ strict: true }).withMessage("isAvailable must be true or false"),
    body("availableUntil").optional({ values: "falsy" }).isISO8601().withMessage("availableUntil must be a date and time"),
  ],
  validate,
  setAvailability
);

router.get(
  "/available",
  [
    query("requestId").isMongoId().withMessage("requestId is required"),
    query("lat").optional().isFloat({ min: -90, max: 90 }).withMessage("Invalid lat"),
    query("lng").optional().isFloat({ min: -180, max: 180 }).withMessage("Invalid lng"),
    query().custom((q) => (q.lat === undefined) === (q.lng === undefined)).withMessage("Send both lat and lng, or neither"),
  ],
  validate,
  availableRiders
);

export default router;
