import { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { chat, getWelcome, feedback } from "../controllers/assistantController.js";
import {
  learningOverview, teachAnswer, listAnswers, updateAnswer, deleteAnswer, listPhrases, updatePhrase, ignoreQuestions,
} from "../controllers/assistantLearningController.js";
import { optionalAuth, protect, authorize } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

// Per account when logged in, per IP for guests (AI replies cost money)
const chatLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: Number(process.env.ASSISTANT_LIMIT) || 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `user:${req.user._id}` : `ip:${ipKeyGenerator(req.ip)}`),
  message: { success: false, message: "You're sending messages too fast. Please wait a few minutes." },
});

router.get("/welcome", [query("lang").optional().isIn(["en", "bn"])], validate, getWelcome);

router.post(
  "/chat",
  optionalAuth,
  chatLimiter,
  [
    body("message").isString().withMessage("Message must be text").bail().trim().isLength({ min: 1, max: 1000 }).withMessage("Messages must be 1-1000 characters"),
    body("lang").optional().isIn(["en", "bn"]),
    body("history").optional().isArray({ max: 24 }).withMessage("History is too long"),
    body("history.*.role").isIn(["user", "assistant"]),
    body("history.*.content").isString().bail().isLength({ max: 4000 }),
    body("history.*.intent").optional({ values: "null" }).isString().isLength({ max: 60 }),
  ],
  validate,
  chat
);

const feedbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `user:${req.user._id}` : `ip:${ipKeyGenerator(req.ip)}`),
  message: { success: false, message: "Too many ratings. Please wait a few minutes." },
});

// 👍 / 👎 on a reply: how the assistant learns
router.post(
  "/feedback",
  optionalAuth,
  feedbackLimiter,
  [body("logId").isMongoId(), body("token").isString().isLength({ min: 10, max: 64 }), body("value").isIn(["up", "down"])],
  validate,
  feedback
);

// ---------- Admin: teach the assistant ----------
const admin = [protect, authorize("admin")];
const id = param("id").isMongoId().withMessage("Invalid id");
const examples = (opt) =>
  [
    (opt ? body("examples").optional() : body("examples")).isArray({ min: 1, max: 30 }).withMessage("Add 1-30 questions"),
    body("examples.*").isString().trim().isLength({ min: 2, max: 300 }).withMessage("Each question must be 2-300 characters"),
  ];
const answerText = [
  body("answer").optional().isObject(),
  body("answer.en").optional().isString().isLength({ max: 2000 }).withMessage("The answer is too long"),
  body("answer.bn").optional().isString().isLength({ max: 2000 }).withMessage("The answer is too long"),
];
const keys = body("keys").optional().isArray({ max: 100 });

router.get("/learning", admin, learningOverview);
router.get("/learning/answers", admin, listAnswers);
router.post(
  "/learning/answers",
  admin,
  [body("title").isString().trim().isLength({ min: 2, max: 120 }).withMessage("Give it a short title"), ...examples(false), ...answerText, keys, body("keys.*").isString()],
  validate,
  teachAnswer
);
router.patch(
  "/learning/answers/:id",
  admin,
  [id, body("title").optional().isString().trim().isLength({ min: 2, max: 120 }), ...examples(true), ...answerText, body("active").optional().isBoolean()],
  validate,
  updateAnswer
);
router.delete("/learning/answers/:id", admin, [id], validate, deleteAnswer);
router.get("/learning/phrases", admin, listPhrases);
router.patch("/learning/phrases/:id", admin, [id, body("active").isBoolean()], validate, updatePhrase);
router.post("/learning/ignore", admin, [body("keys").isArray({ min: 1, max: 100 }), body("keys.*").isString()], validate, ignoreQuestions);

export default router;
