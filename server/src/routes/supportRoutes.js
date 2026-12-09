import { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit from "express-rate-limit";
import {
  getMySupport, mySupportUnread, sendToSupport, readMySupport,
  listSupportThreads, supportAdminUnread, getSupportThread, replyToSupport, readSupportThread, setSupportStatus,
} from "../controllers/supportController.js";
import { protect, authorize } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();
router.use(protect);

const sendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.SUPPORT_SEND_LIMIT) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user._id),
  message: { success: false, message: "You're sending messages too fast. Please slow down." },
});

const textRule = body("text")
  .isString().withMessage("Message must be text").bail()
  .trim().isLength({ min: 1, max: 2000 }).withMessage("Messages must be 1-2000 characters");
const beforeRule = query("before").optional().isISO8601().withMessage("before must be a date");

// The signed-in user's own chat with support
router.get("/", beforeRule, validate, getMySupport);
router.get("/unread", mySupportUnread);
router.post("/messages", sendLimiter, textRule, validate, sendToSupport);
router.patch("/read", readMySupport);

// Admins: every user's chat
const admin = authorize("admin");
const idRule = param("id").isMongoId().withMessage("Invalid chat id");
router.get(
  "/admin/threads",
  admin,
  [
    query("status").optional({ values: "falsy" }).isIn(["open", "closed"]).withMessage("Invalid status"),
    query("q").optional().isString().isLength({ max: 100 }),
    query("page").optional().isInt({ min: 1 }),
  ],
  validate,
  listSupportThreads
);
router.get("/admin/unread", admin, supportAdminUnread);
router.get("/admin/threads/:id", admin, idRule, beforeRule, validate, getSupportThread);
router.post("/admin/threads/:id/messages", admin, sendLimiter, idRule, textRule, validate, replyToSupport);
router.patch("/admin/threads/:id/read", admin, idRule, validate, readSupportThread);
router.patch(
  "/admin/threads/:id/status",
  admin,
  idRule,
  body("status").isIn(["open", "closed"]).withMessage("Status must be open or closed"),
  validate,
  setSupportStatus
);

export default router;
