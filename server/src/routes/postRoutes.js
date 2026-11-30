import express, { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit from "express-rate-limit";
import {
  listPosts, getPost, createPost, updatePost, deletePost, uploadPostImage, getPostImage,
  react, unreact, listComments, addComment, deleteComment, sharePost, shareLink, reportPost,
  POST_IMAGE_MAX_BYTES,
} from "../controllers/postController.js";
import { POST_KINDS, POST_TEXT_MAX, REACTION_TYPES } from "../models/Post.js";
import { COMMENT_TEXT_MAX } from "../models/PostComment.js";
import { REPORT_REASONS } from "../models/PostReport.js";
import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

// Limits on logged-in actions run after protect, so they count per account rather than per IP
const perUser = (windowMs, limit, message, extra = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => String(req.user._id),
    message: { success: false, message },
    ...extra,
  });

// New posts and re-shares share one quota; a rejected (invalid) form doesn't use it up
const postLimiter = perUser(60 * 60 * 1000, Number(process.env.FEED_POST_LIMIT) || 10,
  "You've posted a lot in the last hour. Please try again later.", { skipFailedRequests: true });
const imageLimiter = perUser(60 * 60 * 1000, Number(process.env.FEED_IMAGE_LIMIT) || 20,
  "You've uploaded many photos. Please try again later.");
const reactLimiter = perUser(60 * 1000, 120, "You're reacting too fast. Please slow down.");
const commentLimiter = perUser(10 * 60 * 1000, Number(process.env.FEED_COMMENT_LIMIT) || 30,
  "You're commenting too fast. Please slow down.", { skipFailedRequests: true });
const reportLimiter = perUser(60 * 60 * 1000, 20, "You've sent many reports. Please try again later.");
// External share clicks are public, so they are counted per IP
const shareLinkLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many requests, please slow down" },
});

const imageBody = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: POST_IMAGE_MAX_BYTES });

const idRule = param("id").isMongoId().withMessage("Invalid id");
const cursorRule = query("cursor").optional().isString().withMessage("Invalid cursor").bail().isLength({ max: 200 });
const kindRule = body("kind").optional().isIn(POST_KINDS).withMessage("Invalid post type");
const postText = body("text")
  .optional({ values: "null" })
  .isString().withMessage("Text must be text").bail()
  .trim()
  .isLength({ max: POST_TEXT_MAX }).withMessage(`Text must be at most ${POST_TEXT_MAX} characters`);

// ---------- Photos ----------

router.post("/images", protect, imageLimiter, imageBody, uploadPostImage);
router.get("/images/:id", getPostImage);

// ---------- Reading (anyone) ----------

router.get(
  "/",
  optionalAuth,
  [
    cursorRule,
    query("limit").optional().isInt({ min: 1, max: 20 }).withMessage("limit must be 1-20"),
    query("author").optional().isMongoId().withMessage("Invalid author"),
    query("kind").optional().isIn(POST_KINDS).withMessage("Invalid post type"),
  ],
  validate,
  listPosts
);
router.get("/:id", optionalAuth, [idRule], validate, getPost);
router.get("/:id/comments", optionalAuth, [idRule, cursorRule], validate, listComments);
router.post("/:id/share-link", shareLinkLimiter, optionalAuth, [idRule], validate, shareLink);

// ---------- Logged in ----------

router.post(
  "/",
  protect,
  postLimiter,
  [
    kindRule,
    postText,
    body("image").optional({ values: "null" }).isString().withMessage("Invalid photo").bail().isLength({ max: 100 }),
  ],
  validate,
  createPost
);
router.patch("/:id", protect, [idRule, kindRule, postText], validate, updatePost);
router.delete("/:id", protect, [idRule], validate, deletePost);

router.put(
  "/:id/reaction",
  protect,
  reactLimiter,
  [idRule, body("type").isIn(REACTION_TYPES).withMessage(`Reaction must be one of ${REACTION_TYPES.join(", ")}`)],
  validate,
  react
);
router.delete("/:id/reaction", protect, reactLimiter, [idRule], validate, unreact);

router.post(
  "/:id/comments",
  protect,
  commentLimiter,
  [
    idRule,
    body("text")
      .isString().withMessage("Comment must be text").bail()
      .trim()
      .isLength({ min: 1, max: COMMENT_TEXT_MAX }).withMessage(`Comment must be 1-${COMMENT_TEXT_MAX} characters`),
  ],
  validate,
  addComment
);
router.delete(
  "/:id/comments/:commentId",
  protect,
  [idRule, param("commentId").isMongoId().withMessage("Invalid id")],
  validate,
  deleteComment
);

router.post("/:id/share", protect, postLimiter, [idRule, postText], validate, sharePost);

router.post(
  "/:id/report",
  protect,
  reportLimiter,
  [
    idRule,
    body("reason").isIn(REPORT_REASONS).withMessage("Choose a reason"),
    body("note")
      .optional({ values: "null" })
      .isString().withMessage("Note must be text").bail()
      .trim()
      .isLength({ max: 300 }).withMessage("Note must be at most 300 characters"),
  ],
  validate,
  reportPost
);

export default router;
