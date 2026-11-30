// controllers/postController.js
// News feed ("Stories"): posts, photos, reactions, comments, shares, reports and moderation.
// Contract: docs/news-feed.md. Counters are denormalized on Post and only ever changed with
// atomic $inc updates; decrements are guarded so a count never goes below zero.
import mongoose from "mongoose";
import Post, { REACTION_TYPES } from "../models/Post.js";
import PostImage from "../models/PostImage.js";
import PostReaction from "../models/PostReaction.js";
import PostComment, { MAX_MENTIONS } from "../models/PostComment.js";
import PostReport from "../models/PostReport.js";
import CommentLike from "../models/CommentLike.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import { notifyFeed, notifyFeedAggregate } from "../services/feedNotify.js";
import { emitToPost } from "../services/socket.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const POST_IMAGE_MAX_BYTES = 600 * 1024;
const COMMENTS_PER_PAGE = 20;
const LIST_PAGE_SIZE = 20; // who reacted / who shared
const MENTIONABLE_MAX = 8;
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
  const [latest, reactions, reports] = await Promise.all([
    // The 3 newest reactors of every post on the page in one query (3 so that, with the viewer
    // taken out, 2 others are still left)
    PostReaction.aggregate([
      { $match: { post: { $in: ids } } },
      { $group: { _id: "$post", users: { $topN: { n: 3, sortBy: { createdAt: -1, _id: -1 }, output: "$user" } } } },
    ]),
    viewer ? PostReaction.find({ post: { $in: ids }, user: viewer._id }).select("post type").lean() : [],
    viewer ? PostReport.find({ post: { $in: ids }, reporter: viewer._id }).select("post").lean() : [],
  ]);
  const latestBy = new Map(latest.map((l) => [String(l._id), l.users]));
  const briefs = await authorBriefs([...all.map((p) => p.author), ...latest.flatMap((l) => l.users)]);
  const myReaction = new Map(reactions.map((r) => [String(r.post), r.type]));
  const reported = new Set(reports.map((r) => String(r.post)));

  // Up to 2 people who reacted: the viewer first (if they reacted), then the newest
  const topReactors = (p) => {
    const out = [];
    if (viewer && myReaction.has(String(p._id))) out.push({ id: viewer._id, name: viewer.name });
    for (const u of latestBy.get(String(p._id)) || []) {
      if (out.length >= 2) break;
      if (sameId(u, viewer?._id)) continue;
      const b = briefs.get(String(u));
      if (b) out.push({ id: b.id, name: b.name });
    }
    return out;
  };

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
      topReactors: topReactors(p),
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

// CommentViews with a fixed number of queries. Without a viewer (guests, or the viewer-neutral
// copy sent over the socket) likedByMe / canEdit / canDelete are all false.
const commentViews = async (comments, post, viewer) => {
  if (!comments.length) return [];
  const [briefs, likes] = await Promise.all([
    authorBriefs(comments.flatMap((c) => [c.author, ...(c.mentions || [])])),
    viewer
      ? CommentLike.find({ comment: { $in: comments.map((c) => c._id) }, user: viewer._id }).select("comment").lean()
      : [],
  ]);
  const liked = new Set(likes.map((l) => String(l.comment)));
  const moderator = isAdmin(viewer) || sameId(post.author, viewer?._id);
  return comments.map((c) => ({
    id: c._id,
    postId: c.post,
    parentId: c.parent || null,
    text: c.text,
    createdAt: c.createdAt,
    editedAt: c.editedAt || null,
    author: briefFor(briefs, c.author),
    mentions: (c.mentions || [])
      .map((m) => briefs.get(String(m)))
      .filter(Boolean)
      .map((b) => ({ id: b.id, name: b.name })),
    likeCount: Math.max(c.likeCount || 0, 0),
    likedByMe: liked.has(String(c._id)),
    replyCount: c.parent ? 0 : Math.max(c.replyCount || 0, 0),
    canEdit: !!viewer && sameId(c.author, viewer._id),
    canDelete: !!viewer && (moderator || sameId(c.author, viewer._id)),
  }));
};

// ---------- Live updates (best effort; never fail the request) ----------

const broadcastActivity = async (postId) => {
  try {
    const p = await Post.findById(postId).select("reactionCounts commentCount shareCount").lean();
    if (!p) return;
    const reactionCounts = countsOf(p.reactionCounts);
    emitToPost(p._id, "post:activity", {
      postId: p._id,
      reactionCounts,
      reactionTotal: reactionTotal(reactionCounts),
      commentCount: Math.max(p.commentCount || 0, 0),
      shareCount: Math.max(p.shareCount || 0, 0),
    });
  } catch (err) {
    console.error("Feed live update failed:", err.message);
  }
};

const broadcast = (postId, event, data) => {
  try {
    emitToPost(postId, event, data);
  } catch (err) {
    console.error("Feed live update failed:", err.message);
  }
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

// DELETE /api/posts/:id   (author or admin). Removes its comments (+ their likes), reactions, reports and photo.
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
    CommentLike.deleteMany({ post: post._id }),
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
    await reactionResponse(res, post._id, null);
    broadcastActivity(post._id);
    return;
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
  if (!prev) await notifyReaction(post, req.user);
  await reactionResponse(res, post._id, type);
  broadcastActivity(post._id);
});

// "<name> reacted to your post" / "<name> and N others reacted to your post": one unread
// notification per post, updated in place. N counts the other people who reacted (not the author).
const notifyReaction = async (post, actor) => {
  if (sameId(post.author, actor._id)) return;
  const total = await PostReaction.countDocuments({ post: post._id, user: { $ne: post.author } });
  const others = Math.max(total - 1, 0);
  await notifyFeedAggregate(post.author, {
    title: "New reactions",
    message: others
      ? `${actor.name} and ${others} ${others === 1 ? "other" : "others"} reacted to your post`
      : `${actor.name} reacted to your post`,
    link: `/feed/${post._id}`,
  });
};

// DELETE /api/posts/:id/reaction
export const unreact = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const removed = await PostReaction.findOneAndDelete({ post: post._id, user: req.user._id }).lean();
  if (removed) await decReaction(post._id, removed.type);
  await reactionResponse(res, post._id, null);
  if (removed) broadcastActivity(post._id);
});

// ---------- Who reacted / who shared ----------

// GET /api/posts/:id/reactions?type=&cursor=   newest first, 20 per page
export const listReactions = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const cursor = decodeCursor(req.query.cursor);
  const filter = { post: post._id, ...(req.query.type ? { type: String(req.query.type) } : {}), ...cursorFilter(cursor, true) };
  const rows = await PostReaction.find(filter).sort({ createdAt: -1, _id: -1 }).limit(LIST_PAGE_SIZE + 1).lean();
  const page = rows.slice(0, LIST_PAGE_SIZE);
  const briefs = await authorBriefs(page.map((r) => r.user));
  const counts = countsOf(post.reactionCounts);
  res.json({
    success: true,
    reactions: page.map((r) => ({ user: briefFor(briefs, r.user), type: r.type, createdAt: r.createdAt })),
    counts,
    total: reactionTotal(counts),
    nextCursor: rows.length > LIST_PAGE_SIZE ? encodeCursor(page[page.length - 1]) : null,
  });
});

// GET /api/posts/:id/shares?cursor=   visible re-shares, newest first, 20 per page.
// linkShares = external share clicks = shareCount minus every re-share (hidden ones too).
export const listShares = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const cursor = decodeCursor(req.query.cursor);
  const visible = { sharedPost: post._id, hidden: { $ne: true } };
  const [rows, total, reShares] = await Promise.all([
    Post.find({ ...visible, ...cursorFilter(cursor, true) })
      .select("author text createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(LIST_PAGE_SIZE + 1)
      .lean(),
    Post.countDocuments(visible),
    Post.countDocuments({ sharedPost: post._id }),
  ]);
  const page = rows.slice(0, LIST_PAGE_SIZE);
  const briefs = await authorBriefs(page.map((p) => p.author));
  res.json({
    success: true,
    shares: page.map((p) => ({ id: p._id, text: p.text || "", createdAt: p.createdAt, author: briefFor(briefs, p.author) })),
    total,
    linkShares: Math.max(0, (post.shareCount || 0) - reShares),
    nextCursor: rows.length > LIST_PAGE_SIZE ? encodeCursor(page[page.length - 1]) : null,
  });
});

// ---------- Comments ----------

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// True when "@Name" appears in the text as a whole name (case-insensitive): "@Tisha" matches
// "@tisha," but not "@Tishan"
const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u;
const mentionedIn = (text, name) => {
  const hay = text.toLocaleLowerCase();
  const needle = `@${String(name || "").trim().toLocaleLowerCase()}`;
  if (needle.length < 2) return false;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const next = hay.charAt(i + needle.length);
    if (!next || !WORD_CHAR.test(next)) return true;
  }
  return false;
};

// Keeps only existing, active users (not the author) whose @Name is in the text; at most 10
const resolveMentions = async (ids, text, authorId) => {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter(
    (id) => /^[a-f0-9]{24}$/.test(id) && !sameId(id, authorId)
  );
  if (!wanted.length) return [];
  const users = await User.find({ _id: { $in: wanted }, isActive: true }).select("name").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return wanted
    .filter((id) => byId.has(id) && mentionedIn(text, byId.get(id).name))
    .slice(0, MAX_MENTIONS)
    .map((id) => byId.get(id)._id);
};

const commentLink = (postId, commentId) => `/feed/${postId}?comment=${commentId}`;

// One notification per person, highest priority wins: mention > reply > comment. Never yourself.
const notifyNewComment = async ({ post, comment, actor, mentions, repliedTo }) => {
  const plan = new Map();
  const add = (userId, title, message) => {
    if (!userId || sameId(userId, actor._id) || plan.has(String(userId))) return;
    plan.set(String(userId), { title, message });
  };
  for (const m of mentions) add(m, "You were mentioned", `${actor.name} mentioned you in a comment`);
  for (const r of repliedTo) add(r, "New reply", `${actor.name} replied to your comment`);
  add(post.author, "New comment", `${actor.name} commented on your post`);
  const link = commentLink(post._id, comment._id);
  await Promise.all([...plan].map(([userId, n]) => notifyFeed(userId, { ...n, link })));
};

const pageOfComments = async (filter, cursor) => {
  const rows = await PostComment.find({ ...filter, ...cursorFilter(cursor, false) })
    .sort({ createdAt: 1, _id: 1 })
    .limit(COMMENTS_PER_PAGE + 1)
    .lean();
  const page = rows.slice(0, COMMENTS_PER_PAGE);
  return { page, nextCursor: rows.length > COMMENTS_PER_PAGE ? encodeCursor(page[page.length - 1]) : null };
};

const loadComment = async (post, commentId) => {
  const comment = await PostComment.findOne({ _id: commentId, post: post._id }).lean();
  if (!comment) throw new ApiError(404, "Comment not found");
  return comment;
};

// The viewer-neutral copy sent to everyone watching the post
const neutral = (view) => ({ ...view, likedByMe: false, canEdit: false, canDelete: false });

// GET /api/posts/:id/comments?cursor=   top-level comments, oldest first, 20 per page
export const listComments = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const { page, nextCursor } = await pageOfComments({ post: post._id, parent: null }, decodeCursor(req.query.cursor));
  res.json({ success: true, comments: await commentViews(page, post, req.user), nextCursor });
});

// GET /api/posts/:id/comments/:commentId/replies?cursor=   oldest first, 20 per page
export const listReplies = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const target = await loadComment(post, req.params.commentId);
  const topId = target.parent || target._id;
  const { page, nextCursor } = await pageOfComments({ post: post._id, parent: topId }, decodeCursor(req.query.cursor));
  res.json({ success: true, replies: await commentViews(page, post, req.user), nextCursor });
});

// GET /api/posts/:id/comments/:commentId   one comment (+ its top-level parent) for deep links
export const getComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await loadComment(post, req.params.commentId);
  const parent = comment.parent ? await PostComment.findOne({ _id: comment.parent, post: post._id }).lean() : null;
  const [view, parentView] = await commentViews(parent ? [comment, parent] : [comment], post, req.user);
  res.json({ success: true, comment: view, parent: parentView || null });
});

// POST /api/posts/:id/comments   { text, parentId?, mentions? }
export const addComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const text = str(req.body.text);

  // A reply to a reply is attached to the same top-level comment
  let parent = null;
  const repliedTo = [];
  if (req.body.parentId) {
    const target = await PostComment.findOne({ _id: req.body.parentId, post: post._id }).select("author parent").lean();
    if (!target) throw new ApiError(404, "The comment you replied to no longer exists");
    repliedTo.push(target.author);
    parent = target.parent
      ? await PostComment.findOne({ _id: target.parent, post: post._id }).select("author").lean()
      : target;
    if (!parent) throw new ApiError(404, "The comment you replied to no longer exists");
    repliedTo.push(parent.author);
  }
  const mentions = await resolveMentions(req.body.mentions, text, req.user._id);

  const comment = await PostComment.create({
    post: post._id,
    author: req.user._id,
    text,
    parent: parent?._id || null,
    mentions,
  });
  const updated = await Post.findOneAndUpdate({ _id: post._id }, { $inc: { commentCount: 1 } }, { new: true })
    .select("commentCount")
    .lean();
  if (!updated) {
    // The post was deleted meanwhile
    await PostComment.deleteOne({ _id: comment._id });
    throw new ApiError(404, "Post not found");
  }
  if (parent) {
    const p = await PostComment.findOneAndUpdate({ _id: parent._id }, { $inc: { replyCount: 1 } }, { new: true })
      .select("_id")
      .lean();
    if (!p) {
      // The parent was deleted meanwhile (its replies went with it)
      await PostComment.deleteOne({ _id: comment._id });
      await Post.updateOne({ _id: post._id, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } });
      throw new ApiError(404, "The comment you replied to no longer exists");
    }
  }
  await notifyNewComment({ post, comment, actor: req.user, mentions, repliedTo });

  const [view] = await commentViews([comment.toObject()], post, req.user);
  res.status(201).json({ success: true, comment: view, commentCount: updated.commentCount });
  if (!post.hidden) broadcast(post._id, "comment:new", { postId: post._id, comment: neutral(view) });
  broadcastActivity(post._id);
});

// PATCH /api/posts/:id/comments/:commentId   { text, mentions? }  comment author only.
// Without `mentions` the existing ones are kept (if their @Name is still in the text).
export const editComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await loadComment(post, req.params.commentId);
  if (!sameId(comment.author, req.user._id)) throw new ApiError(403, "You can only edit your own comments");

  const text = str(req.body.text);
  const requested = Array.isArray(req.body.mentions) ? req.body.mentions : comment.mentions || [];
  const mentions = await resolveMentions(requested, text, req.user._id);
  const set = { mentions };
  if (text !== comment.text) {
    set.text = text;
    set.editedAt = new Date();
  }
  const updated = await PostComment.findOneAndUpdate({ _id: comment._id }, { $set: set }, { new: true, runValidators: true }).lean();
  if (!updated) throw new ApiError(404, "Comment not found");

  const before = new Set((comment.mentions || []).map(String));
  const added = mentions.filter((m) => !before.has(String(m)));
  const link = commentLink(post._id, comment._id);
  await Promise.all(
    added.map((m) =>
      notifyFeed(m, { title: "You were mentioned", message: `${req.user.name} mentioned you in a comment`, link })
    )
  );
  const [view] = await commentViews([updated], post, req.user);
  res.json({ success: true, comment: view });
});

// Lowers Post.commentCount by n without going below zero
const decCommentCount = async (postId, n) => {
  if (n <= 0) return;
  const r = await Post.updateOne({ _id: postId, commentCount: { $gte: n } }, { $inc: { commentCount: -n } });
  if (!r.matchedCount) await Post.updateOne({ _id: postId, commentCount: { $gt: 0 } }, { $set: { commentCount: 0 } });
};

// DELETE /api/posts/:id/comments/:commentId   comment author, post author or admin.
// Deleting a top-level comment also deletes its replies; likes go with them.
export const deleteComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await loadComment(post, req.params.commentId);
  const allowed = sameId(comment.author, req.user._id) || sameId(post.author, req.user._id) || isAdmin(req.user);
  if (!allowed) throw new ApiError(403, "You can't delete this comment");

  const del = await PostComment.deleteOne({ _id: comment._id });
  if (del.deletedCount) {
    let removed = 1;
    const gone = [comment._id];
    if (!comment.parent) {
      const replies = await PostComment.find({ parent: comment._id }).select("_id").lean();
      gone.push(...replies.map((r) => r._id));
      removed += (await PostComment.deleteMany({ parent: comment._id })).deletedCount;
    } else {
      await PostComment.updateOne({ _id: comment.parent, replyCount: { $gt: 0 } }, { $inc: { replyCount: -1 } });
    }
    await Promise.all([CommentLike.deleteMany({ comment: { $in: gone } }), decCommentCount(post._id, removed)]);
  }
  const commentCount = Math.max((await Post.findById(post._id).select("commentCount").lean())?.commentCount ?? 0, 0);
  res.json({ success: true, commentCount });
  if (del.deletedCount) {
    broadcast(post._id, "comment:deleted", { postId: post._id, commentId: comment._id, parentId: comment.parent || null });
    broadcastActivity(post._id);
  }
});

// ---------- Comment likes ----------

// "<name> liked your comment" / "<name> and N others liked your comment", updated in place
const notifyLike = async (post, comment, actor) => {
  if (sameId(comment.author, actor._id)) return;
  const total = await CommentLike.countDocuments({ comment: comment._id, user: { $ne: comment.author } });
  const others = Math.max(total - 1, 0);
  await notifyFeedAggregate(comment.author, {
    title: "Comment likes",
    message: others
      ? `${actor.name} and ${others} ${others === 1 ? "other" : "others"} liked your comment`
      : `${actor.name} liked your comment`,
    link: commentLink(post._id, comment._id),
  });
};

const likeCountOf = async (commentId) =>
  Math.max((await PostComment.findById(commentId).select("likeCount").lean())?.likeCount ?? 0, 0);

// PUT /api/posts/:id/comments/:commentId/like   idempotent
export const likeComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await loadComment(post, req.params.commentId);
  const key = { comment: comment._id, user: req.user._id };
  let inserted = false;
  try {
    const r = await CommentLike.updateOne(key, { $setOnInsert: { ...key, post: post._id } }, { upsert: true });
    inserted = r.upsertedCount === 1;
  } catch (err) {
    if (err.code !== 11000) throw err; // a parallel request liked it first
  }
  if (!inserted) return res.json({ success: true, liked: true, likeCount: await likeCountOf(comment._id) });

  const c = await PostComment.findOneAndUpdate({ _id: comment._id }, { $inc: { likeCount: 1 } }, { new: true })
    .select("likeCount")
    .lean();
  if (!c) {
    await CommentLike.deleteOne(key);
    throw new ApiError(404, "Comment not found");
  }
  await notifyLike(post, comment, req.user);
  res.json({ success: true, liked: true, likeCount: c.likeCount });
  broadcast(post._id, "comment:liked", { postId: post._id, commentId: comment._id, likeCount: c.likeCount });
});

// DELETE /api/posts/:id/comments/:commentId/like
export const unlikeComment = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const comment = await loadComment(post, req.params.commentId);
  const del = await CommentLike.deleteOne({ comment: comment._id, user: req.user._id });
  if (del.deletedCount) {
    await PostComment.updateOne({ _id: comment._id, likeCount: { $gt: 0 } }, { $inc: { likeCount: -1 } });
  }
  const likeCount = await likeCountOf(comment._id);
  res.json({ success: true, liked: false, likeCount });
  if (del.deletedCount) broadcast(post._id, "comment:liked", { postId: post._id, commentId: comment._id, likeCount });
});

// ---------- @mentions ----------

// GET /api/posts/:id/mentionable?q=   up to 8 { id, name, avatar }: people on this post first
// (author, commenters, reactors; name contains q), then other active users whose name starts
// with q (only when q has 2+ characters). Never yourself, never phone/email.
export const mentionable = asyncHandler(async (req, res) => {
  const post = await loadVisiblePost(req.params.id, req.user);
  const q = str(req.query.q).replace(/^@+/, "").trim().slice(0, 50);
  const [commenters, reactors] = await Promise.all([
    PostComment.distinct("author", { post: post._id }),
    PostReaction.distinct("user", { post: post._id }),
  ]);
  const onPost = [post.author, ...commenters, ...reactors].filter((id) => !sameId(id, req.user._id));
  const participants = await User.find({
    _id: { $in: onPost },
    isActive: true,
    ...(q ? { name: new RegExp(escapeRegex(q), "i") } : {}),
  })
    .select("name avatar")
    .sort({ name: 1 })
    .limit(50)
    .lean();
  // The post author first, then by name
  participants.sort((a, b) => Number(sameId(b._id, post.author)) - Number(sameId(a._id, post.author)));
  let users = participants.slice(0, MENTIONABLE_MAX);
  if (q.length >= 2 && users.length < MENTIONABLE_MAX) {
    const others = await User.find({
      _id: { $nin: [...onPost, req.user._id] },
      isActive: true,
      name: new RegExp(`^${escapeRegex(q)}`, "i"),
    })
      .select("name avatar")
      .sort({ name: 1 })
      .limit(MENTIONABLE_MAX - users.length)
      .lean();
    users = users.concat(others);
  }
  res.json({ success: true, users: users.map((u) => ({ id: u._id, name: u.name, avatar: u.avatar || null })) });
});

// ---------- A person's posts page ----------

// GET /api/posts/authors/:userId   { author: AuthorBrief, postCount } (posts the viewer can see)
export const getAuthor = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.userId).select("_id").lean();
  if (!user) throw new ApiError(404, "User not found");
  const [briefs, postCount] = await Promise.all([
    authorBriefs([user._id]),
    Post.countDocuments({ author: user._id, ...visibilityFilter(req.user) }),
  ]);
  res.json({ success: true, author: briefFor(briefs, user._id), postCount });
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
  broadcastActivity(original._id);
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
  broadcastActivity(post._id);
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
