// server/src/scripts/feedTests.js
//
// News feed ("Stories"): posts, photos, cursor pagination, guest reading, reactions, comments,
// shares, share-link counter, reports, edit/delete permissions and cascades, hidden posts,
// admin moderation, notifications, and no phone/email leaks.
//
// Needs the API running (npm run dev). Creates "ZZ Feed" users and their posts in MongoDB and
// removes everything at the end. Run: npm run test:feed

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../config/db.js";
import User from "../models/User.js";
import DonorProfile from "../models/DonorProfile.js";
import Post from "../models/Post.js";
import PostImage from "../models/PostImage.js";
import PostReaction from "../models/PostReaction.js";
import PostComment from "../models/PostComment.js";
import PostReport from "../models/PostReport.js";
import CommentLike from "../models/CommentLike.js";
import Notification from "../models/Notification.js";
import { loginThrough2fa } from "./helpers/twoFactorLogin.js";

const BASE = process.env.BASE_URL || "http://localhost:5000";
const PASSWORD = "password123";
const RUN = Date.now().toString(36).toUpperCase();

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${!ok && detail ? `\n     → ${detail}` : ""}`);
};
const section = (t) => console.log(`\n— ${t} —`);

const bodies = []; // every response body, for the leak check
const api = async (method, path, token, body) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (res.status === 429) throw new Error(`Rate limited (429) on ${method} ${path}. Restart the server.`);
  const text = await res.text();
  bodies.push({ path: `${method} ${path}`, text });
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, data };
};
const raw = (method, path, token, body, type, extra = {}) =>
  fetch(BASE + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(type ? { "Content-Type": type } : {}), ...extra },
    body,
  });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x20, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(500, 2)]);

const created = { userIds: [], phones: [], emails: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199997" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!created.phones.includes(phone) && !(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const makeUser = async (label, extra = {}) => {
  const phone = await freePhone();
  const email = `zz-feed-${label.toLowerCase()}-${RUN.toLowerCase()}@example.com`;
  const user = await User.create({
    name: `ZZ Feed ${label} ${RUN}`,
    phone,
    email,
    isEmailVerified: true,
    passwordHash: await bcrypt.hash(PASSWORD, 10),
    role: "user",
    ...extra,
  });
  created.userIds.push(user._id);
  created.phones.push(phone);
  created.emails.push(email);
  const r = await loginThrough2fa(api, { phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { id: String(user._id), name: user.name, token: r.data.token };
};

const feedNotes = (user) => Notification.find({ user: user.id, type: "feed" }).sort({ createdAt: 1 }).lean();
const getPost = (id, token) => api("GET", `/api/posts/${id}`, token);

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const alice = await makeUser("Alice");
  const bob = await makeUser("Bob");
  const carol = await makeUser("Carol");
  const pager = await makeUser("Pager");
  const admin = await makeUser("Admin", { role: "admin" });
  await DonorProfile.create({ user: alice.id, bloodGroup: "O+", dateOfBirth: new Date("1997-01-01"), district: "Dhaka" });

  // ---------------------------------------------------------------
  section("Creating posts");
  const anon = await api("POST", "/api/posts", null, { text: "hi" });
  check("guests cannot post (401)", anon.status === 401, `status ${anon.status}`);

  const p1 = await api("POST", "/api/posts", alice.token, { kind: "thanks", text: "  Thank you to the donor who saved my mother!  " });
  const main = p1.data?.post;
  check("create a text post (201)", p1.status === 201 && !!main?.id, `status ${p1.status} ${JSON.stringify(p1.data)}`);
  check("  text is trimmed, kind kept", main?.text === "Thank you to the donor who saved my mother!" && main?.kind === "thanks", JSON.stringify(main));
  check(
    "  PostView shape",
    main && main.author?.name === alice.name && main.author?.role === "user" && main.author?.isDonor === true &&
      main.reactionTotal === 0 && main.myReaction === null && main.commentCount === 0 && main.shareCount === 0 &&
      main.sharedPost === null && main.canEdit === true && main.canDelete === true && main.reportedByMe === false &&
      main.hidden === false && main.image === null && main.editedAt === null &&
      JSON.stringify(main.reactionCounts) === JSON.stringify({ love: 0, support: 0, inspired: 0 }),
    JSON.stringify(main)
  );
  const bobPost = (await api("POST", "/api/posts", bob.token, { text: "Bob's awareness post", kind: "awareness" })).data?.post;
  check("  default kind for another post", bobPost?.kind === "awareness" && bobPost?.author?.isDonor === false, JSON.stringify(bobPost));
  const deflt = await api("POST", "/api/posts", carol.token, { text: "Carol here" });
  check("  kind defaults to experience", deflt.data?.post?.kind === "experience", JSON.stringify(deflt.data));

  const empty = await api("POST", "/api/posts", alice.token, { text: "   " });
  check("empty post without a photo is refused (400)", empty.status === 400, `status ${empty.status}`);
  const long = await api("POST", "/api/posts", alice.token, { text: "x".repeat(2001) });
  check("text over 2000 characters is refused (400)", long.status === 400, `status ${long.status}`);
  const max = await api("POST", "/api/posts", carol.token, { text: "y".repeat(2000) });
  check("text of exactly 2000 characters is fine (201)", max.status === 201, `status ${max.status}`);
  const badKind = await api("POST", "/api/posts", alice.token, { text: "hi", kind: "advert" });
  check("unknown kind is refused (400)", badKind.status === 400, `status ${badKind.status}`);
  const objText = await api("POST", "/api/posts", alice.token, { text: { $gt: "" } });
  check("non-text text is refused (400)", objText.status === 400, `status ${objText.status}`);
  const fakeImg = await api("POST", "/api/posts", alice.token, { image: "https://evil.example.com/x.png" });
  check("a foreign image address is refused (400)", fakeImg.status === 400, `status ${fakeImg.status}`);
  const missingImg = await api("POST", "/api/posts", alice.token, { image: `/api/posts/images/${new mongoose.Types.ObjectId()}` });
  check("an image that was never uploaded is refused (400)", missingImg.status === 400, `status ${missingImg.status}`);

  // ---------------------------------------------------------------
  section("Photos");
  const upAnon = await raw("POST", "/api/posts/images", null, PNG, "image/png");
  check("guests cannot upload (401)", upAnon.status === 401, `status ${upAnon.status}`);
  const up = await raw("POST", "/api/posts/images", alice.token, PNG, "image/png");
  const upData = await up.json();
  check("upload a PNG (201) → image path", up.status === 201 && /^\/api\/posts\/images\/[a-f0-9]{24}$/.test(upData.image || ""), `status ${up.status} ${JSON.stringify(upData)}`);
  const upW = await raw("POST", "/api/posts/images", alice.token, WEBP, "image/webp");
  check("upload a WebP (201)", upW.status === 201, `status ${upW.status}`);
  const fake = await raw("POST", "/api/posts/images", alice.token, Buffer.from("<script>alert(1)</script>"), "image/png");
  check("a non-image file is refused (400)", fake.status === 400, `status ${fake.status}`);
  const lie = await raw("POST", "/api/posts/images", alice.token, PNG, "image/jpeg");
  const lieData = await lie.json();
  const lieDoc = lieData.image ? await PostImage.findById(lieData.image.split("/").pop()).lean() : null;
  check("  type comes from the bytes, not the header", lieDoc?.contentType === "image/png", JSON.stringify(lieData));
  const big = await raw("POST", "/api/posts/images", alice.token, Buffer.concat([PNG, Buffer.alloc(700 * 1024)]), "image/png");
  check("a file over 600 KB is refused (413)", big.status === 413, `status ${big.status}`);
  const okBig = await raw("POST", "/api/posts/images", alice.token, Buffer.concat([PNG, Buffer.alloc(500 * 1024)]), "image/png");
  check("a 500 KB file is accepted", okBig.status === 201, `status ${okBig.status}`);
  const svg = await raw("POST", "/api/posts/images", alice.token, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml");
  check("SVG is not accepted", svg.status === 400 || svg.status === 415, `status ${svg.status}`);

  const img = await raw("GET", upData.image);
  const bytes = Buffer.from(await img.arrayBuffer());
  check("anyone can load the photo (200), same bytes, image/png", img.status === 200 && bytes.equals(PNG) && img.headers.get("content-type")?.startsWith("image/png"), `status ${img.status}`);
  check("  Cross-Origin-Resource-Policy: cross-origin", img.headers.get("cross-origin-resource-policy") === "cross-origin");
  check("  cached forever (immutable)", img.headers.get("cache-control") === "public, max-age=31536000, immutable", img.headers.get("cache-control"));
  check("  nosniff", img.headers.get("x-content-type-options") === "nosniff");
  const cond = await raw("GET", upData.image, null, undefined, undefined, { "If-None-Match": img.headers.get("etag") });
  check("  ETag answers 304", cond.status === 304, `status ${cond.status}`);
  const badImg = await raw("GET", "/api/posts/images/not-an-id");
  check("  a bad id answers 404", badImg.status === 404, `status ${badImg.status}`);

  const steal = await api("POST", "/api/posts", bob.token, { image: upData.image });
  check("someone else's photo cannot be used (400)", steal.status === 400, `status ${steal.status}`);
  const photo = await api("POST", "/api/posts", alice.token, { image: upData.image, kind: "experience" });
  const photoPost = photo.data?.post;
  check("photo-only post (201)", photo.status === 201 && photoPost?.image === upData.image && photoPost?.text === "", `status ${photo.status} ${JSON.stringify(photo.data)}`);
  const imgDoc = await PostImage.findById(upData.image.split("/").pop()).lean();
  check("  the photo is attached to the post", String(imgDoc?.post) === String(photoPost?.id));
  const reuse = await api("POST", "/api/posts", alice.token, { image: upData.image, text: "again" });
  check("  a photo cannot be used twice (400)", reuse.status === 400, `status ${reuse.status}`);

  // ---------------------------------------------------------------
  section("Reading and pagination");
  const guestFeed = await api("GET", "/api/posts");
  check("guests can read the feed", guestFeed.status === 200 && Array.isArray(guestFeed.data?.posts) && "nextCursor" in (guestFeed.data || {}), `status ${guestFeed.status}`);
  check("  default page size ≤ 10", guestFeed.data?.posts?.length <= 10);
  const guestAlice = await api("GET", `/api/posts?author=${alice.id}`);
  const gp = guestAlice.data?.posts?.find((p) => p.id === main.id);
  check("guest view of a post: no edit/delete, no reaction, no hidden flag", gp && gp.canEdit === false && gp.canDelete === false && gp.myReaction === null && gp.reportedByMe === false && !("hidden" in gp), JSON.stringify(gp));
  check("  newest first", guestAlice.data?.posts?.[0]?.id === photoPost.id && guestAlice.data?.posts?.[1]?.id === main.id, JSON.stringify(guestAlice.data?.posts?.map((p) => p.id)));
  const single = await getPost(main.id);
  check("guests can open one post", single.status === 200 && single.data?.post?.id === main.id, `status ${single.status}`);
  const nope = await getPost(new mongoose.Types.ObjectId());
  check("unknown post → 404", nope.status === 404, `status ${nope.status}`);
  const badId = await getPost("xyz");
  check("bad id → 400", badId.status === 400, `status ${badId.status}`);
  check("limit over 20 is refused (400)", (await api("GET", "/api/posts?limit=21")).status === 400);
  check("bad cursor is refused (400)", (await api("GET", "/api/posts?cursor=bm90LWEtY3Vyc29y")).status === 400);
  check("bad kind filter is refused (400)", (await api("GET", "/api/posts?kind=nope")).status === 400);
  const kindF = await api("GET", `/api/posts?author=${alice.id}&kind=thanks`);
  check("kind filter", kindF.data?.posts?.length === 1 && kindF.data.posts[0].id === main.id, JSON.stringify(kindF.data?.posts?.map((p) => p.kind)));

  // 25 posts, several with identical createdAt, to prove the cursor has no gaps or duplicates
  const base = Date.now() - 60 * 60 * 1000;
  const docs = Array.from({ length: 25 }, (_, i) => ({
    author: pager.id,
    text: `ZZ page post ${i}`,
    createdAt: new Date(base + (i < 6 ? 0 : i * 1000)),
    updatedAt: new Date(),
  }));
  const inserted = await Post.insertMany(docs);
  const expected = inserted
    .map((d) => d.toObject())
    .sort((a, b) => b.createdAt - a.createdAt || (String(b._id) < String(a._id) ? -1 : 1))
    .map((d) => String(d._id));
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const r = await api("GET", `/api/posts?author=${pager.id}&limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (r.status !== 200) break;
    seen.push(...r.data.posts.map((p) => p.id));
    cursor = r.data.nextCursor;
    pages++;
  } while (cursor && pages < 10);
  check("cursor pagination: 4 pages of 7", pages === 4, `pages ${pages}`);
  check("  all 25 posts, in order, no duplicates or gaps", JSON.stringify(seen) === JSON.stringify(expected), `${seen.length} seen`);

  // ---------------------------------------------------------------
  section("Reactions");
  const R = (u, type) => api("PUT", `/api/posts/${main.id}/reaction`, u.token, { type });
  const guestR = await api("PUT", `/api/posts/${main.id}/reaction`, null, { type: "love" });
  check("guests cannot react (401)", guestR.status === 401, `status ${guestR.status}`);
  check("unknown reaction type is refused (400)", (await R(bob, "angry")).status === 400);
  let r = await R(bob, "love");
  check("react love", r.status === 200 && r.data.myReaction === "love" && r.data.reactionCounts.love === 1 && r.data.reactionTotal === 1, JSON.stringify(r.data));
  r = await R(bob, "love");
  check("same reaction again removes it", r.data.myReaction === null && r.data.reactionCounts.love === 0 && r.data.reactionTotal === 0, JSON.stringify(r.data));
  await R(bob, "love");
  r = await R(bob, "support");
  check("another type switches it", r.data.myReaction === "support" && r.data.reactionCounts.love === 0 && r.data.reactionCounts.support === 1 && r.data.reactionTotal === 1, JSON.stringify(r.data));
  r = await R(carol, "inspired");
  check("second person adds to the total", r.data.reactionTotal === 2 && r.data.reactionCounts.inspired === 1, JSON.stringify(r.data));
  const asCarol = await getPost(main.id, carol.token);
  check("  myReaction shows in the post view", asCarol.data?.post?.myReaction === "inspired", JSON.stringify(asCarol.data?.post?.myReaction));
  r = await api("DELETE", `/api/posts/${main.id}/reaction`, bob.token);
  check("remove own reaction", r.data.myReaction === null && r.data.reactionCounts.support === 0 && r.data.reactionTotal === 1, JSON.stringify(r.data));
  r = await api("DELETE", `/api/posts/${main.id}/reaction`, bob.token);
  check("  removing again never goes negative", r.status === 200 && r.data.reactionCounts.support === 0 && r.data.reactionTotal === 1, JSON.stringify(r.data));
  // Many requests at once: the counters must match the stored reactions
  await Promise.all([
    ...Array.from({ length: 6 }, (_, i) => R(bob, ["love", "support", "inspired"][i % 3])),
    ...Array.from({ length: 5 }, () => R(alice, "love")),
  ]);
  const after = await Post.findById(main.id).lean();
  const stored = await PostReaction.aggregate([{ $match: { post: new mongoose.Types.ObjectId(main.id) } }, { $group: { _id: "$type", n: { $sum: 1 } } }]);
  const byType = Object.fromEntries(stored.map((s) => [s._id, s.n]));
  const consistent = ["love", "support", "inspired"].every((t) => (after.reactionCounts[t] || 0) === (byType[t] || 0));
  check("concurrent reactions keep the counts exact", consistent, `counts ${JSON.stringify(after.reactionCounts)} stored ${JSON.stringify(byType)}`);

  // ---------------------------------------------------------------
  section("Comments");
  const C = (u, text, postId = main.id) => api("POST", `/api/posts/${postId}/comments`, u?.token, { text });
  check("guests cannot comment (401)", (await C(null, "hi")).status === 401);
  check("empty comment is refused (400)", (await C(bob, "   ")).status === 400);
  check("comment over 1000 characters is refused (400)", (await C(bob, "z".repeat(1001))).status === 400);
  const before = (await feedNotes(alice)).length;
  const c1 = await C(bob, "  So glad she is well!  ");
  check("add a comment (201)", c1.status === 201 && c1.data?.comment?.text === "So glad she is well!" && c1.data?.commentCount === 1, `status ${c1.status} ${JSON.stringify(c1.data)}`);
  check("  CommentView shape", c1.data?.comment?.author?.name === bob.name && c1.data?.comment?.canDelete === true && !!c1.data?.comment?.createdAt, JSON.stringify(c1.data?.comment));
  const notes = await feedNotes(alice);
  const cn = notes[notes.length - 1];
  check(
    "  post author is notified (type feed, link /feed/<id>?comment=<commentId>)",
    notes.length === before + 1 && cn?.message === `${bob.name} commented on your post` && cn?.link === `/feed/${main.id}?comment=${c1.data?.comment?.id}`,
    JSON.stringify(cn)
  );
  const c2 = await C(alice, "Thank you!");
  check("author comments on own post", c2.status === 201 && c2.data.commentCount === 2);
  check("  no notification for your own comment", (await feedNotes(alice)).length === before + 1);
  const list = await api("GET", `/api/posts/${main.id}/comments`);
  check(
    "guests can read comments, oldest first, cannot delete",
    list.status === 200 && list.data.comments.map((c) => c.id).join() === [c1.data.comment.id, c2.data.comment.id].join() &&
      list.data.comments.every((c) => c.canDelete === false) && list.data.nextCursor === null,
    JSON.stringify(list.data)
  );
  const listAlice = await api("GET", `/api/posts/${main.id}/comments`, alice.token);
  check("  post author can delete every comment on it", listAlice.data?.comments?.every((c) => c.canDelete === true));
  const listCarol = await api("GET", `/api/posts/${main.id}/comments`, carol.token);
  check("  others cannot", listCarol.data?.comments?.every((c) => c.canDelete === false));
  const dc = (u, cid) => api("DELETE", `/api/posts/${main.id}/comments/${cid}`, u.token);
  const carolDel = await dc(carol, c1.data.comment.id);
  check("a stranger cannot delete a comment (403)", carolDel.status === 403, `status ${carolDel.status}`);
  const aliceDel = await dc(alice, c1.data.comment.id);
  check("post author deletes someone's comment", aliceDel.status === 200 && aliceDel.data.commentCount === 1, JSON.stringify(aliceDel.data));
  const again = await dc(alice, c1.data.comment.id);
  check("  deleting it again → 404", again.status === 404, `status ${again.status}`);
  const c3 = await C(bob, "One more");
  const bobDel = await dc(bob, c3.data.comment.id);
  check("comment author deletes own comment", bobDel.status === 200 && bobDel.data.commentCount === 1, JSON.stringify(bobDel.data));
  const adminDel = await dc(admin, c2.data.comment.id);
  check("admin deletes any comment", adminDel.status === 200 && adminDel.data.commentCount === 0, JSON.stringify(adminDel.data));

  // Comment pagination on Bob's post
  const cbase = Date.now() - 10 * 60 * 1000;
  await PostComment.insertMany(
    Array.from({ length: 25 }, (_, i) => ({ post: bobPost.id, author: carol.id, text: `c${i}`, createdAt: new Date(cbase + (i < 4 ? 0 : i * 1000)) }))
  );
  const cp1 = await api("GET", `/api/posts/${bobPost.id}/comments`);
  const cp2 = await api("GET", `/api/posts/${bobPost.id}/comments?cursor=${encodeURIComponent(cp1.data?.nextCursor || "")}`);
  const allC = [...(cp1.data?.comments || []), ...(cp2.data?.comments || [])].map((c) => c.id);
  check(
    "comment pages: 20 + 5, no duplicates, oldest first",
    cp1.data?.comments?.length === 20 && cp2.data?.comments?.length === 5 && cp2.data.nextCursor === null && new Set(allC).size === 25 &&
      [...cp1.data.comments, ...cp2.data.comments].every((c, i, a) => i === 0 || new Date(a[i - 1].createdAt) <= new Date(c.createdAt)),
    `${cp1.data?.comments?.length} + ${cp2.data?.comments?.length}`
  );

  // ---------------------------------------------------------------
  section("Sharing");
  const nBefore = (await feedNotes(alice)).length;
  const s1 = await api("POST", `/api/posts/${main.id}/share`, bob.token, { text: "  Must read  " });
  const share1 = s1.data?.post;
  check("share to feed (201) → the new share post", s1.status === 201 && share1?.text === "Must read" && share1?.author?.name === bob.name, `status ${s1.status} ${JSON.stringify(s1.data)}`);
  check("  embeds the original (without its own sharedPost)", share1?.sharedPost?.id === main.id && !("sharedPost" in (share1?.sharedPost || {})) && share1?.sharedPost?.author?.name === alice.name, JSON.stringify(share1?.sharedPost));
  check("  original shareCount = 1", (await getPost(main.id)).data?.post?.shareCount === 1);
  const sn = (await feedNotes(alice)).slice(nBefore);
  check("  original author is notified", sn.length === 1 && sn[0].message === `${bob.name} shared your post` && sn[0].link === `/feed/${main.id}`, JSON.stringify(sn));
  const s2 = await api("POST", `/api/posts/${share1.id}/share`, carol.token, {});
  check("sharing a share re-shares the original", s2.status === 201 && s2.data?.post?.sharedPost?.id === main.id && s2.data?.post?.text === "", JSON.stringify(s2.data?.post?.sharedPost?.id));
  check("  original shareCount = 2, the share's stays 0", (await getPost(main.id)).data?.post?.shareCount === 2 && (await getPost(share1.id)).data?.post?.shareCount === 0);
  const nb2 = (await feedNotes(alice)).length;
  const s3 = await api("POST", `/api/posts/${main.id}/share`, alice.token, {});
  check("sharing your own post works but does not notify you", s3.status === 201 && (await feedNotes(alice)).length === nb2, `status ${s3.status}`);
  check("guests cannot share to the feed (401)", (await api("POST", `/api/posts/${main.id}/share`, null, {})).status === 401);
  const tooLongShare = await api("POST", `/api/posts/${main.id}/share`, bob.token, { text: "q".repeat(2001) });
  check("share text over 2000 characters is refused (400)", tooLongShare.status === 400, `status ${tooLongShare.status}`);

  const link1 = await api("POST", `/api/posts/${main.id}/share-link`);
  check("external share click (guest) → shareCount 4", link1.status === 200 && link1.data?.shareCount === 4, JSON.stringify(link1.data));
  const link2 = await api("POST", `/api/posts/${main.id}/share-link`, bob.token);
  check("  and again (logged in) → 5", link2.data?.shareCount === 5, JSON.stringify(link2.data));

  // ---------------------------------------------------------------
  section("Reports");
  const rep = (u, b, id = main.id) => api("POST", `/api/posts/${id}/report`, u?.token, b);
  check("guests cannot report (401)", (await rep(null, { reason: "spam" })).status === 401);
  const own = await rep(alice, { reason: "spam" });
  check("you cannot report your own post (403)", own.status === 403, `status ${own.status}`);
  check("unknown reason is refused (400)", (await rep(bob, { reason: "boring" })).status === 400);
  check("note over 300 characters is refused (400)", (await rep(bob, { reason: "other", note: "n".repeat(301) })).status === 400);
  const rb = await rep(bob, { reason: "spam" });
  check("report a post", rb.status === 200 && rb.data?.success === true, `status ${rb.status} ${JSON.stringify(rb.data)}`);
  const dup = await rep(bob, { reason: "abuse" });
  check("  reporting twice → 409", dup.status === 409, `status ${dup.status}`);
  const rc = await rep(carol, { reason: "selling_blood", note: "  Asking money for blood  " });
  check("  second reporter with a note", rc.status === 200);
  check("  reportedByMe is true for the reporter", (await getPost(main.id, bob.token)).data?.post?.reportedByMe === true);
  check("  reportCount = 2", (await Post.findById(main.id).lean()).reportCount === 2);

  // ---------------------------------------------------------------
  section("Editing");
  const ed = (u, b, id = main.id) => api("PATCH", `/api/posts/${id}`, u.token, b);
  check("others cannot edit (403)", (await ed(bob, { text: "hacked" })).status === 403);
  check("admins cannot edit someone's text (403)", (await ed(admin, { text: "hacked" })).status === 403);
  const e1 = await ed(alice, { text: "  Thank you, kind donor!  " });
  check("author edits the text, editedAt set", e1.status === 200 && e1.data?.post?.text === "Thank you, kind donor!" && !!e1.data?.post?.editedAt, JSON.stringify(e1.data));
  const e2 = await ed(alice, { kind: "experience" });
  check("author changes the kind", e2.status === 200 && e2.data?.post?.kind === "experience", JSON.stringify(e2.data?.post?.kind));
  check("text cannot be emptied on a text-only post (400)", (await ed(alice, { text: "  " })).status === 400);
  check("too long edit is refused (400)", (await ed(alice, { text: "x".repeat(2001) })).status === 400);
  const e3 = await ed(alice, { text: "" }, photoPost.id);
  check("a photo post may have no text", e3.status === 200, `status ${e3.status}`);

  // ---------------------------------------------------------------
  section("Admin moderation and hidden posts");
  const notAdmin = await api("GET", "/api/admin/posts", bob.token);
  check("non-admins cannot list for moderation (403)", notAdmin.status === 403, `status ${notAdmin.status}`);
  const reported = await api("GET", "/api/admin/posts?status=reported", admin.token);
  const rp = reported.data?.posts?.find((p) => p.id === main.id);
  check("admin sees reported posts", reported.status === 200 && !!rp && typeof reported.data.total === "number" && reported.data.page === 1 && typeof reported.data.pages === "number", `status ${reported.status}`);
  check(
    "  with reportCount and the reports",
    rp?.reportCount === 2 && rp?.reports?.length === 2 &&
      rp.reports.some((x) => x.reason === "selling_blood" && x.note === "Asking money for blood" && x.reporter?.name === carol.name && x.createdAt) &&
      rp.reports.every((x) => Object.keys(x.reporter).join() === "name"),
    JSON.stringify(rp?.reports)
  );
  check("bad status is refused (400)", (await api("GET", "/api/admin/posts?status=weird", admin.token)).status === 400);
  const nh = (await feedNotes(alice)).length;
  check("non-admins cannot hide (403)", (await api("PATCH", `/api/admin/posts/${main.id}`, bob.token, { hidden: true })).status === 403);
  const hide = await api("PATCH", `/api/admin/posts/${main.id}`, admin.token, { hidden: true });
  check("admin hides a post", hide.status === 200 && hide.data?.post?.hidden === true, JSON.stringify(hide.data));
  const hn = (await feedNotes(alice)).slice(nh);
  check("  the author is notified", hn.length === 1 && hn[0].link === `/feed/${main.id}`, JSON.stringify(hn));
  check("hidden must be a boolean (400)", (await api("PATCH", `/api/admin/posts/${main.id}`, admin.token, { hidden: "yes" })).status === 400);
  check("hidden post → 404 for guests", (await getPost(main.id)).status === 404);
  check("  → 404 for other users", (await getPost(main.id, bob.token)).status === 404);
  const ownHidden = await getPost(main.id, alice.token);
  check("  the author still sees it, marked hidden", ownHidden.status === 200 && ownHidden.data?.post?.hidden === true);
  check("  admins see it", (await getPost(main.id, admin.token)).data?.post?.hidden === true);
  const gFeed = await api("GET", `/api/posts?author=${alice.id}`);
  check("  not in the guest feed", gFeed.data?.posts?.every((p) => p.id !== main.id));
  const bFeed = await api("GET", `/api/posts?author=${alice.id}`, bob.token);
  check("  not in another user's feed", bFeed.data?.posts?.every((p) => p.id !== main.id));
  const aFeed = await api("GET", `/api/posts?author=${alice.id}`, alice.token);
  check("  in the author's own feed, marked hidden", aFeed.data?.posts?.find((p) => p.id === main.id)?.hidden === true);
  const shareGuest = await getPost(share1.id);
  check("  shares of it show unavailable to others", JSON.stringify(shareGuest.data?.post?.sharedPost) === JSON.stringify({ id: main.id, unavailable: true }), JSON.stringify(shareGuest.data?.post?.sharedPost));
  check("  hidden post cannot be reacted to / commented by others (404)", (await R(carol, "love")).status === 404 && (await C(carol, "hi")).status === 404);
  check("  nor shared (404)", (await api("POST", `/api/posts/${share1.id}/share`, carol.token, {})).status === 404);
  const hiddenList = await api("GET", "/api/admin/posts?status=hidden", admin.token);
  check("admin 'hidden' list includes it", hiddenList.data?.posts?.some((p) => p.id === main.id && p.hidden === true));
  const unhide = await api("PATCH", `/api/admin/posts/${main.id}`, admin.token, { hidden: false });
  check("unhide → visible again", unhide.status === 200 && (await getPost(main.id)).status === 200);
  check("  unhiding does not notify", (await feedNotes(alice)).length === nh + 1);

  // ---------------------------------------------------------------
  section("Deleting");
  check("others cannot delete (403)", (await api("DELETE", `/api/posts/${main.id}`, bob.token)).status === 403);
  check("guests cannot delete (401)", (await api("DELETE", `/api/posts/${main.id}`)).status === 401);
  const imgId = upData.image.split("/").pop();
  const dPhoto = await api("DELETE", `/api/posts/${photoPost.id}`, alice.token);
  check("author deletes the photo post", dPhoto.status === 200);
  check("  its photo is removed", !(await PostImage.exists({ _id: imgId })) && (await raw("GET", upData.image)).status === 404);
  const dMain = await api("DELETE", `/api/posts/${main.id}`, alice.token);
  check("author deletes the main post", dMain.status === 200, `status ${dMain.status}`);
  check("  it answers 404 now", (await getPost(main.id)).status === 404);
  const left = await Promise.all([
    PostComment.countDocuments({ post: main.id }),
    PostReaction.countDocuments({ post: main.id }),
    PostReport.countDocuments({ post: main.id }),
  ]);
  check("  its comments, reactions and reports are gone", left.every((n) => n === 0), JSON.stringify(left));
  const shareAfter = await getPost(share1.id, bob.token);
  check("  shares of it remain, showing unavailable", shareAfter.status === 200 && JSON.stringify(shareAfter.data?.post?.sharedPost) === JSON.stringify({ id: main.id, unavailable: true }), JSON.stringify(shareAfter.data?.post?.sharedPost));
  const shareOfDead = await api("POST", `/api/posts/${share1.id}/share`, carol.token, {});
  check("  re-sharing a share of a deleted post → 404", shareOfDead.status === 404, `status ${shareOfDead.status}`);
  const admDel = await api("DELETE", `/api/posts/${bobPost.id}`, admin.token);
  check("admin deletes anyone's post", admDel.status === 200 && (await PostComment.countDocuments({ post: bobPost.id })) === 0, `status ${admDel.status}`);

  // ---------------------------------------------------------------
  section("Privacy");
  // Only the feed answers (the login answer naturally contains your own account details)
  const feedBodies = bodies.filter((b) => /\/api\/(admin\/)?posts/.test(b.path));
  const leaks = feedBodies.filter((b) => created.phones.some((p) => b.text.includes(p)) || created.emails.some((e) => b.text.includes(e)) || /"(phone|email)"\s*:/.test(b.text));
  check(`no phone numbers or emails in any of ${feedBodies.length} feed responses`, leaks.length === 0, leaks.map((l) => l.path).slice(0, 5).join(", "));
};

try {
  await run();
} catch (err) {
  failed++;
  console.error("\n💥 Test run aborted:", err.message);
} finally {
  if (mongoose.connection.readyState === 1) {
    const users = created.userIds;
    const posts = await Post.find({ author: { $in: users } }).select("_id").lean();
    const postIds = posts.map((p) => p._id);
    await PostComment.deleteMany({ $or: [{ post: { $in: postIds } }, { author: { $in: users } }] });
    await CommentLike.deleteMany({ $or: [{ post: { $in: postIds } }, { user: { $in: users } }] });
    await PostReaction.deleteMany({ $or: [{ post: { $in: postIds } }, { user: { $in: users } }] });
    await PostReport.deleteMany({ $or: [{ post: { $in: postIds } }, { reporter: { $in: users } }] });
    await PostImage.deleteMany({ $or: [{ post: { $in: postIds } }, { owner: { $in: users } }] });
    const p = await Post.deleteMany({ _id: { $in: postIds } });
    await Notification.deleteMany({ user: { $in: users } });
    await DonorProfile.deleteMany({ user: { $in: users } });
    const u = await User.deleteMany({ _id: { $in: users }, name: /^ZZ Feed / });
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${p.deletedCount} posts`);
    await mongoose.disconnect();
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
