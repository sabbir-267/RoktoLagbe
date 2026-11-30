// controllers/postController.js
// News feed ("Stories"): posts, photos, reactions, comments, shares, reports and moderation.
// Contract: docs/news-feed.md. Counters are denormalized on Post and only ever changed with
// atomic $inc updates; decrements are guarded so a count never goes below zero.
import mongoose from "mongoose";
import Post, { REACTION_TYPES } from "../models/Post.js";
import PostImage from "../models/PostImage.js";
import PostReaction from "../models/PostReaction.js";
import PostComment from "../models/PostComment.js";
import PostReport from "../models/PostReport.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import { notifyFeed } from "../services/feedNotify.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const POST_IMAGE_MAX_BYTES = 600 * 1024;
const COMMENTS_PER_PAGE = 20;
const ADMIN_PAGE_SIZE = 20;
const IMAGE_PATH = /^\/api\/posts\/images\/([a-f0-9]{24})$/;
const UNCLAIMED_IMAGE_TTL = 24 * 60 * 60 * 1000;

const isAdmin = (user) => user?.role === "admin";
const sameId = (a, b) => !!a && !!b && String(a) === String(b);
const str = (v) => (typeof v === "string" ? v.trim() : "");

// ---------- Cursors ----------
// Opaque to the client: base64url of "<createdAt ISO>_<id>"

const encodeCursor = (doc) => Buffer.from(`${doc.createdAt.toISOString()}_${doc._id}`).toString("base64url");

const decodeCursor = (cursor) => {
  if (cursor === undefined || cursor === null || cursor === "") return null;
  const raw = typeof cursor === "string" ? Buffer.from(cursor, "base64url").toString("utf8") : "";
  const cut = raw.lastIndexOf("_");
  const date = new Date(raw.slice(0, cut));
  const id = raw.slice(cut + 1);
  if (cut < 1 || Number.isNaN(date.getTime()) || !/^[a-f0-9]{24}$/.test(id)) {
    throw new ApiError(400, "Invalid cursor");
  }
  return { date, id: new mongoose.Types.ObjectId(id) };
};

// Newest first ("before" the cursor) or oldest first ("after" it)
const cursorFilter = (c, newestFirst) => {
  if (!c) return {};
  const op = newestFirst ? "$lt" : "$gt";
  return { $or: [{ createdAt: { [op]: c.date } }, { createdAt: c.date, _id: { [op]: c.id } }] };
};

// ---------- Visibility ----------

// Hidden posts are seen only by their author and by admins
const canSee = (post, viewer) => !!post && (!post.hidden || sameId(post.author, viewer?._id) || isAdmin(viewer));

const visibilityFilter = (viewer) => {
  if (isAdmin(viewer)) return {};
  if (viewer) return { $or: [{ hidden: { $ne: true } }, { author: viewer._id }] };
  return { hidden: { $ne: true } };
};

const loadVisiblePost = async (id, viewer) => {
  const post = await Post.findById(id).lean();
  if (!canSee(post, viewer)) throw new ApiError(404, "Post not found");
  return post;
};

// ---------- Views ----------

const reactionTotal = (c = {}) => REACTION_TYPES.reduce((sum, t) => sum + (c[t] || 0), 0);
const countsOf = (c = {}) => Object.fromEntries(REACTION_TYPES.map((t) => [t, Math.max(c[t] || 0, 0)]));

const authorBriefs = async (userIds) => {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const [users, donors] = await Promise.all([
    User.find({ _id: { $in: ids } }).select("name avatar role").lean(),
    DonorProfile.find({ user: { $in: ids } }).select("user").lean(),
  ]);
  const donorSet = new Set(donors.map((d) => String(d.user)));
  return new Map(
    users.map((u) => [
      String(u._id),
      { id: u._id, name: u.name, avatar: u.avatar || null, role: u.role, isDonor: donorSet.has(String(u._id)) },
    ])
  );
};

const briefFor = (briefs, id) =>
  briefs.get(String(id)) || { id: id || null, name: "Deleted user", avatar: null, role: "user", isDonor: false };

// Builds PostViews for a page of posts with a fixed number of queries (not one per post)
const buildViews = async (posts, viewer) => {
  if (!posts.length) return [];
  const sharedIds = [...new Set(posts.filter((p) => p.sharedPost).map((p) => String(p.sharedPost)))];
  const originals = sharedIds.length ? await Post.find({ _id: { $in: sharedIds } }).lean() : [];
  const originalById = new Map(originals.filter((o) => canSee(o, viewer)).map((o) => [String(o._id), o]));

  const all = [...posts, ...originalById.values()];
  const ids = all.map((p) => p._id);
  const [briefs, reactions, reports] = await Promise.all([
    authorBriefs(all.map((p) => p.author)),
    viewer ? PostReaction.find({ post: { $in: ids }, user: viewer._id }).select("post type").lean() : [],
    viewer ? PostReport.find({ post: { $in: ids }, reporter: viewer._id }).select("post").lean() : [],
  ]);
  const myReaction = new Map(reactions.map((r) => [String(r.post), r.type]));
  const reported = new Set(reports.map((r) => String(r.post)));

  const view = (p) => {
    const mine = sameId(p.author, viewer?._id);
    const v = {
      id: p._id,
      kind: p.kind || "experience",
      text: p.text || "",
      image: p.image || null,
      createdAt: p.createdAt,
      editedAt: p.editedAt || null,
      author: briefFor(briefs, p.author),
      reactionCounts: countsOf(p.reactionCounts),
      reactionTotal: reactionTotal(countsOf(p.reactionCounts)),
      myReaction: myReaction.get(String(p._id)) || null,
      commentCount: Math.max(p.commentCount || 0, 0),
      shareCount: Math.max(p.shareCount || 0, 0),
      canEdit: mine,
      canDelete: mine || isAdmin(viewer),
      reportedByMe: reported.has(String(p._id)),
    };
    if (mine || isAdmin(viewer)) v.hidden = !!p.hidden;
    return v;
  };

  return posts.map((p) => {
    const v = view(p);
    if (!p.sharedPost) v.sharedPost = null;
    else {
      const o = originalById.get(String(p.sharedPost));
      v.sharedPost = o ? view(o) : { id: p.sharedPost, unavailable: true };
    }
    return v;
  });
};

const buildView = async (post, viewer) => (await buildViews([post], viewer))[0];

const commentViews = async (comments, post, viewer) => {
  const briefs = await authorBriefs(comments.map((c) => c.author));
  const moderator = isAdmin(viewer) || sameId(post.author, viewer?._id);
  return comments.map((c) => ({
    id: c._id,
    text: c.text,
    createdAt: c.createdAt,
    author: briefFor(briefs, c.author),
    canDelete: !!viewer && (moderator || sameId(c.author, viewer._id)),
  }));
};

// ---------- Feed ----------

// GET /api/posts?cursor=&limit=&author=&kind=
export const listPosts = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 20);
  const cursor = decodeCursor(req.query.cursor);
  const and = [visibilityFilter(req.user), cursorFilter(cursor, true)];
  if (req.query.author) and.push({ author: new mongoose.Types.ObjectId(String(req.query.author)) });
  if (req.query.kind) and.push({ kind: String(req.query.kind) });

  const rows = await Post.find({ $and: and.filter((f) => Object.keys(f).length) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const page = rows.slice(0, limit);
  res.json({
    success: true,
    posts: await buildViews(page, req.user),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
  });
});

// GET /api/posts/:id
export const getPost = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  res.json({ success: true, post: await buildView(post, req.user) });
});

// ---------- Create / edit / delete ----------

// Attaches an uploaded photo (owned by the caller, not used yet) to a new post id
const claimImage = async (imagePath, userId, postId) => {
  const m = IMAGE_PATH.exec(imagePath);
  if (!m) throw new ApiError(400, "Invalid photo");
  const claimed = await PostImage.findOneAndUpdate(
    { _id: m[1], owner: userId, post: { $exists: false } },
    { $set: { post: postId } },
    { projection: { _id: 1 } }
  );
  if (!claimed) throw new ApiError(400, "Photo not found. Please upload it again.");
  return claimed._id;
};

// POST /api/posts   { kind?, text?, image? }
export const createPost = asyncHandler(async (req, res) => {
  const text = str(req.body.text);
  const image = str(req.body.image) || null;
  if (!text && !image) throw new ApiError(400, "Write something or add a photo");

  const postId = new mongoose.Types.ObjectId();
  let imageId = null;
  if (image) imageId = await claimImage(image, req.user._id, postId);
  try {
    const post = await Post.create({
      _id: postId,
      author: req.user._id,
      kind: req.body.kind || "experience",
      text,
      ...(image ? { image } : {}),
    });
    res.status(201).json({ success: true, post: await buildView(post.toObject(), req.user) });
  } catch (err) {
    if (imageId) await PostImage.updateOne({ _id: imageId, post: postId }, { $unset: { post: 1 } }).catch(() => {});
    throw err;
  }
});

// PATCH /api/posts/:id   { text?, kind? }  (author only)
export const updatePost = asyncHandler(async (req, res) => {
  const post = await Post.findById(req.params.id).lean();
  if (!canSee(post, req.user)) throw new ApiError(404, "Post not found");
  if (!sameId(post.author, req.user._id)) throw new ApiError(403, "You can only edit your own posts");

  const set = {};
  if (req.body.kind !== undefined) set.kind = req.body.kind;
  if (req.body.text !== undefined && req.body.text !== null) {
    const text = str(req.body.text);
    if (!text && !post.image && !post.sharedPost) throw new ApiError(400, "Write something or add a photo");
    if (text !== (post.text || "")) {
      set.text = text;
      set.editedAt = new Date();
    }
  }
  const updated = Object.keys(set).length
    ? await Post.findByIdAndUpdate(post._id, { $set: set }, { new: true, runValidators: true }).lean()
    : post;
  if (!updated) throw new ApiError(404, "Post not found");
  res.json({ success: true, post: await buildView(updated, req.user) });
});

// DELETE /api/posts/:id   (author or admin). Removes its comments, reactions, reports and photo.
// Shares of it stay and show "no longer available".
export const deletePost = asyncHandler(async (req, res) => {
  const post = await Post.findById(req.params.id).lean();
  if (!canSee(post, req.user)) throw new ApiError(404, "Post not found");
  if (!sameId(post.author, req.user._id) && !isAdmin(req.user)) {
    throw new ApiError(403, "You can only delete your own posts");
  }
  const del = await Post.deleteOne({ _id: post._id });
  if (!del.deletedCount) throw new ApiError(404, "Post not found");

  const imageMatch = post.image && IMAGE_PATH.exec(post.image);
  await Promise.all([
    PostComment.deleteMany({ post: post._id }),
    PostReaction.deleteMany({ post: post._id }),
    PostReport.deleteMany({ post: post._id }),
    PostImage.deleteMany({ $or: [{ post: post._id }, ...(imageMatch ? [{ _id: imageMatch[1] }] : [])] }),
    // A deleted re-share no longer counts toward the original's shares
    post.sharedPost
      ? Post.updateOne({ _id: post.sharedPost, shareCount: { $gt: 0 } }, { $inc: { shareCount: -1 } })
      : null,
  ]);
  res.json({ success: true });
});

// ---------- Photos ----------

// Trust the file's first bytes, not the Content-Type header the browser claims
const sniff = (buf) => {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
};

// POST /api/posts/images   Body: the image bytes → { image: "/api/posts/images/<id>" }
export const uploadPostImage = asyncHandler(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new ApiError(400, "Choose a JPG, PNG or WebP picture");
  const type = sniff(buf);
  if (!type) throw new ApiError(400, "That file is not a JPG, PNG or WebP picture");

  const img = await PostImage.create({ owner: req.user._id, data: buf, contentType: type });
  // Housekeeping: photos never attached to a post are removed after a day
  PostImage.deleteMany({ post: { $exists: false }, createdAt: { $lt: new Date(Date.now() - UNCLAIMED_IMAGE_TTL) } }).catch(() => {});
  res.status(201).json({ success: true, image: `/api/posts/images/${img._id}` });
});

// GET /api/posts/images/:id   Public. An image never changes, so it is cached forever.
export const getPostImage = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, "No picture");
  const img = await PostImage.findById(req.params.id).select("data contentType").lean();
  if (!img) throw new ApiError(404, "No picture");
  const etag = `"${img._id}"`;
  res.set({
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "public, max-age=31536000, immutable",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  });
  if (req.headers["if-none-match"] === etag) return res.status(304).end();
  res.type(img.contentType).send(img.data.buffer ? Buffer.from(img.data.buffer) : img.data);
});

// ---------- Reactions ----------

const decReaction = (postId, type) =>
  Post.updateOne({ _id: postId, [`reactionCounts.${type}`]: { $gt: 0 } }, { $inc: { [`reactionCounts.${type}`]: -1 } });
const incReaction = (postId, type) => Post.updateOne({ _id: postId }, { $inc: { [`reactionCounts.${type}`]: 1 } });

const reactionResponse = async (res, postId, myReaction) => {
  const p = await Post.findById(postId).select("reactionCounts").lean();
  const reactionCounts = countsOf(p?.reactionCounts);
  res.json({ success: true, myReaction, reactionCounts, reactionTotal: reactionTotal(reactionCounts) });
};

// PUT /api/posts/:id/reaction   { type }  same type again removes it; another type switches
export const react = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const { type } = req.body;
  const key = { post: post._id, user: req.user._id };

  // Same type again → remove it
  const removed = await PostReaction.findOneAndDelete({ ...key, type });
  if (removed) {
    await decReaction(post._id, type);
    return reactionResponse(res, post._id, null);
  }

  // New reaction or switch. The returned document is the previous one (if any).
  let prev;
  try {
    prev = await PostReaction.findOneAndUpdate(key, { $set: { type } }, { upsert: true, new: false, setDefaultsOnInsert: true }).lean();
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Two requests upserted at once; the other one created the row, so this one switches it
    prev = await PostReaction.findOneAndUpdate(key, { $set: { type } }, { new: false }).lean();
  }
  if (!prev) await incReaction(post._id, type);
  else if (prev.type !== type) await Promise.all([incReaction(post._id, type), decReaction(post._id, prev.type)]);
  return reactionResponse(res, post._id, type);
});

// DELETE /api/posts/:id/reaction
export const unreact = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const removed = await PostReaction.findOneAndDelete({ post: post._id, user: req.user._id }).lean();
  if (removed) await decReaction(post._id, removed.type);
  return reactionResponse(res, post._id, null);
});

// ---------- Comments ----------

// GET /api/posts/:id/comments?cursor=   oldest first, 20 per page
export const listComments = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const cursor = decodeCursor(req.query.cursor);
  const rows = await PostComment.find({ post: post._id, ...cursorFilter(cursor, false) })
    .sort({ createdAt: 1, _id: 1 })
    .limit(COMMENTS_PER_PAGE + 1)
    .lean();
  const page = rows.slice(0, COMMENTS_PER_PAGE);
  res.json({
    success: true,
    comments: await commentViews(page, post, req.user),
    nextCursor: rows.length > COMMENTS_PER_PAGE ? encodeCursor(page[page.length - 1]) : null,
  });
});

// POST /api/posts/:id/comments   { text }
export const addComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await PostComment.create({ post: post._id, author: req.user._id, text: str(req.body.text) });
  const updated = await Post.findOneAndUpdate({ _id: post._id }, { $inc: { commentCount: 1 } }, { new: true })
    .select("commentCount")
    .lean();
  if (!updated) {
    // The post was deleted meanwhile
    await PostComment.deleteOne({ _id: comment._id });
    throw new ApiError(404, "Post not found");
  }
  if (!sameId(post.author, req.user._id)) {
    await notifyFeed(post.author, {
      title: "New comment",
      message: `${req.user.name} commented on your post`,
      link: `/feed/${post._id}`,
    });
  }
  const [view] = await commentViews([comment.toObject()], post, req.user);
  res.status(201).json({ success: true, comment: view, commentCount: updated.commentCount });
});

// DELETE /api/posts/:id/comments/:commentId   comment author, post author or admin
export const deleteComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await PostComment.findOne({ _id: req.params.commentId, post: post._id }).lean();
  if (!comment) throw new ApiError(404, "Comment not found");
  const allowed = sameId(comment.author, req.user._id) || sameId(post.author, req.user._id) || isAdmin(req.user);
  if (!allowed) throw new ApiError(403, "You can't delete this comment");

  const del = await PostComment.deleteOne({ _id: comment._id });
  let commentCount;
  if (del.deletedCount) {
    const p = await Post.findOneAndUpdate(
      { _id: post._id, commentCount: { $gt: 0 } },
      { $inc: { commentCount: -1 } },
      { new: true }
    ).select("commentCount").lean();
    commentCount = p?.commentCount;
  }
  if (commentCount === undefined) {
    commentCount = (await Post.findById(post._id).select("commentCount").lean())?.commentCount ?? 0;
  }
  res.json({ success: true, commentCount });
});

// ---------- Sharing ----------

// POST /api/posts/:id/share   { text? }  re-share to the feed (always the original post)
export const sharePost = asyncHandler(async (req, res) => {
  const target = await loadVisiblePost(req.params.id, req.user);
  const original = target.sharedPost ? await Post.findById(target.sharedPost).lean() : target;
  if (!canSee(original, req.user)) throw new ApiError(404, "This post is no longer available");

  const share = await Post.create({
    author: req.user._id,
    kind: original.kind || "experience",
    text: str(req.body.text),
    sharedPost: original._id,
  });
  await Post.updateOne({ _id: original._id }, { $inc: { shareCount: 1 } });
  if (!sameId(original.author, req.user._id)) {
    await notifyFeed(original.author, {
      title: "Your post was shared",
      message: `${req.user.name} shared your post`,
      link: `/feed/${original._id}`,
    });
  }
  res.status(201).json({ success: true, post: await buildView(share.toObject(), req.user) });
});

// POST /api/posts/:id/share-link   an external share (copy link / native share) was used
export const shareLink = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const p = await Post.findOneAndUpdate({ _id: post._id }, { $inc: { shareCount: 1 } }, { new: true })
    .select("shareCount")
    .lean();
  if (!p) throw new ApiError(404, "Post not found");
  res.json({ success: true, shareCount: p.shareCount });
});

// ---------- Reports ----------

// POST /api/posts/:id/report   { reason, note? }
export const reportPost = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  if (sameId(post.author, req.user._id)) throw new ApiError(403, "You can't report your own post");
  if (await PostReport.exists({ post: post._id, reporter: req.user._id })) {
    throw new ApiError(409, "You have already reported this post");
  }
  const note = str(req.body.note);
  try {
    await PostReport.create({ post: post._id, reporter: req.user._id, reason: req.body.reason, ...(note ? { note } : {}) });
  } catch (err) {
    if (err.code === 11000) throw new ApiError(409, "You have already reported this post");
    throw err;
  }
  await Post.updateOne({ _id: post._id }, { $inc: { reportCount: 1 } });
  res.json({ success: true });
});

// ---------- Admin moderation ----------

// GET /api/admin/posts?status=reported|hidden|all&page=
export const adminListPosts = asyncHandler(async (req, res) => {
  const status = req.query.status || "reported";
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = ADMIN_PAGE_SIZE;
  const filter = status === "reported" ? { reportCount: { $gt: 0 } } : status === "hidden" ? { hidden: true } : {};
  const sort = status === "reported" ? { reportCount: -1, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 };

  const [rows, total] = await Promise.all([
    Post.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    Post.countDocuments(filter),
  ]);
  const [views, reports] = await Promise.all([
    buildViews(rows, req.user),
    PostReport.find({ post: { $in: rows.map((p) => p._id) } })
      .sort({ createdAt: -1 })
      .populate("reporter", "name")
      .lean(),
  ]);
  const byPost = new Map();
  for (const r of reports) {
    const list = byPost.get(String(r.post)) || [];
    list.push({ reason: r.reason, note: r.note || "", reporter: { name: r.reporter?.name || "Deleted user" }, createdAt: r.createdAt });
    byPost.set(String(r.post), list);
  }
  res.json({
    success: true,
    posts: views.map((v, i) => ({ ...v, reportCount: rows[i].reportCount || 0, reports: byPost.get(String(v.id)) || [] })),
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  });
});

// PATCH /api/admin/posts/:id   { hidden }  hiding notifies the author
export const adminSetHidden = asyncHandler(async (req, res) => {
  const hidden = req.body.hidden;
  const before = await Post.findOneAndUpdate({ _id: req.params.id }, { $set: { hidden } }, { new: false }).lean();
  if (!before) throw new ApiError(404, "Post not found");
  if (hidden && !before.hidden) {
    await notifyFeed(before.author, {
      title: "Your post was hidden",
      message: "An admin hid your post because it may break the community rules. Only you can still see it.",
      link: `/feed/${before._id}`,
    });
  }
  res.json({ success: true, post: await buildView({ ...before, hidden }, req.user) });
});
