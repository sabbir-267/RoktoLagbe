import express, { Router } from "express";
import { body, param, query } from "express-validator";
import rateLimit from "express-rate-limit";
import {
  listPosts, getPost, createPost, updatePost, deletePost, uploadPostImage, getPostImage,
  react, unreact, listComments, addComment, deleteComment, sharePost, shareLink, reportPost,
  listReactions, listShares, listReplies, getComment, editComment, likeComment, unlikeComment,
  mentionable, getAuthor, POST_IMAGE_MAX_BYTES,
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
const likeLimiter = perUser(60 * 1000, 120, "You're liking too fast. Please slow down.");
const mentionLimiter = perUser(60 * 1000, 60, "Too many searches. Please slow down.");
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
const commentIdRule = param("commentId").isMongoId().withMessage("Invalid id");
const commentText = body("text")
  .isString().withMessage("Comment must be text").bail()
  .trim()
  .isLength({ min: 1, max: COMMENT_TEXT_MAX }).withMessage(`Comment must be 1-${COMMENT_TEXT_MAX} characters`);
// Ids of people @mentioned; the server keeps only those whose @Name is in the text (max 10)
const mentionRules = [
  body("mentions").optional({ values: "null" }).isArray({ max: 50 }).withMessage("Invalid mentions"),
  body("mentions.*").isMongoId().withMessage("Invalid mention"),
];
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
// Declared before "/:id" so "authors" is not taken for a post id
router.get("/authors/:userId", optionalAuth, [param("userId").isMongoId().withMessage("Invalid id")], validate, getAuthor);
router.get("/:id", optionalAuth, [idRule], validate, getPost);
router.get(
  "/:id/reactions",
  optionalAuth,
  [idRule, cursorRule, query("type").optional().isIn(REACTION_TYPES).withMessage("Invalid reaction type")],
  validate,
  listReactions
);
router.get("/:id/shares", optionalAuth, [idRule, cursorRule], validate, listShares);
router.get("/:id/comments", optionalAuth, [idRule, cursorRule], validate, listComments);
router.get("/:id/comments/:commentId/replies", optionalAuth, [idRule, commentIdRule, cursorRule], validate, listReplies);
router.get("/:id/comments/:commentId", optionalAuth, [idRule, commentIdRule], validate, getComment);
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
    commentText,
    body("parentId").optional({ values: "falsy" }).isMongoId().withMessage("Invalid comment to reply to"),
    ...mentionRules,
  ],
  validate,
  addComment
);
router.patch("/:id/comments/:commentId", protect, commentLimiter, [idRule, commentIdRule, commentText, ...mentionRules], validate, editComment);
router.delete("/:id/comments/:commentId", protect, [idRule, commentIdRule], validate, deleteComment);
router.put("/:id/comments/:commentId/like", protect, likeLimiter, [idRule, commentIdRule], validate, likeComment);
router.delete("/:id/comments/:commentId/like", protect, likeLimiter, [idRule, commentIdRule], validate, unlikeComment);
router.get(
  "/:id/mentionable",
  protect,
  mentionLimiter,
  [idRule, query("q").optional().isString().withMessage("Invalid search").bail().isLength({ max: 50 })],
  validate,
  mentionable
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
