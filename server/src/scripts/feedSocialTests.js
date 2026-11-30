// server/src/scripts/feedSocialTests.js
//
// News feed part 2: who reacted (topReactors, reactions list), who shared, replies, @mentions,
// comment edit / likes, deep links, aggregated notifications, mentionable people, a person's
// posts header, and live updates over Socket.IO (post:watch, comment:new, post:activity, ...).
//
// Needs the API running (npm run dev). Creates "ZZ Feed2" users and their posts in MongoDB and
// removes everything at the end. Run: npm run test:feed:social

import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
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

// The server has no socket.io client; the web client's copy is used (or the test is skipped)
let ioClient = null;
try {
  const require = createRequire(fileURLToPath(new URL("../../../client/package.json", import.meta.url)));
  ioClient = require("socket.io-client").io;
} catch {
  try {
    ioClient = createRequire(import.meta.url)("socket.io-client").io;
  } catch {
    ioClient = null;
  }
}

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${!ok && detail ? `\n     → ${detail}` : ""}`);
};
const section = (t) => console.log(`\n— ${t} —`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bodies = [];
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

const created = { userIds: [], phones: [], emails: [] };

const freePhone = async () => {
  for (let i = 0; i < 50; i++) {
    const phone = "0199996" + String(Math.floor(Math.random() * 1e4)).padStart(4, "0");
    if (!created.phones.includes(phone) && !(await User.exists({ phone }))) return phone;
  }
  throw new Error("Could not find a free test phone number");
};

const insertUser = async (label, extra = {}) => {
  const phone = await freePhone();
  const email = `zz-feed2-${label.toLowerCase()}-${RUN.toLowerCase()}@example.com`;
  const user = await User.create({
    name: `ZZ Feed2 ${label} ${RUN}`,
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
  return { id: String(user._id), name: user.name, phone };
};

const makeUser = async (label, extra = {}) => {
  const u = await insertUser(label, extra);
  const r = await loginThrough2fa(api, { phone: u.phone, password: PASSWORD });
  if (r.status !== 200) throw new Error(`Could not log in ${label}: ${r.status} ${JSON.stringify(r.data)}`);
  return { ...u, token: r.data.token };
};

const notes = (user, extra = {}) => Notification.find({ user: user.id, type: "feed", ...extra }).sort({ createdAt: 1 }).lean();
const ids = (list) => (list || []).map((x) => String(x.id));

// ---------- sockets ----------
const sockets = [];
const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = ioClient(BASE, { auth: token ? { token } : {}, transports: ["websocket"], reconnection: false, forceNew: true });
    sockets.push(s);
    s.events = [];
    s.onAny((event, data) => s.events.push({ event, data }));
    s.on("connect", () => resolve(s));
    s.on("connect_error", (err) => reject(err));
    setTimeout(() => reject(new Error("socket connect timeout")), 5000);
  });
const emitAck = (s, event, payload) =>
  new Promise((resolve) => {
    s.emit(event, payload, (ack) => resolve(ack));
    setTimeout(() => resolve(null), 3000);
  });
const waitFor = async (s, event, pred = () => true, timeout = 3000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const hit = s.events.find((e) => e.event === event && pred(e.data));
    if (hit) return hit.data;
    await sleep(25);
  }
  return null;
};

const run = async () => {
  const health = await api("GET", "/api/health").catch(() => null);
  if (!health || health.status !== 200) throw new Error(`API not reachable at ${BASE}. Start it with npm run dev.`);
  await connectDB();

  const alice = await makeUser("Alice");
  const bob = await makeUser("Bob");
  const carol = await makeUser("Carol");
  const dave = await makeUser("Dave");
  const admin = await makeUser("Admin", { role: "admin" });
  const eve = await insertUser("Eve", { isActive: false }); // deactivated: never mentionable
  const mallory = await insertUser("Mallory");
  const extras = [];
  for (let i = 0; i < 25; i++) extras.push(await insertUser(`M${String(i).padStart(2, "0")}`));
  await DonorProfile.create({ user: alice.id, bloodGroup: "A+", dateOfBirth: new Date("1995-01-01"), district: "Dhaka" });

  const P = (await api("POST", "/api/posts", alice.token, { text: "ZZ Feed2 main post" })).data?.post;
  if (!P?.id) throw new Error("Could not create the main post");
  const other = (await api("POST", "/api/posts", bob.token, { text: "ZZ Feed2 other post" })).data?.post;

  // ---------------------------------------------------------------
  section("Who reacted: topReactors");
  check("a new post has no topReactors", Array.isArray(P.topReactors) && P.topReactors.length === 0, JSON.stringify(P.topReactors));
  const R = (u, type, id = P.id) => api("PUT", `/api/posts/${id}/reaction`, u.token, { type });
  await R(bob, "love");
  await sleep(15);
  await R(carol, "support");
  await sleep(15);
  await R(dave, "inspired");
  const asCarol = (await api("GET", `/api/posts/${P.id}`, carol.token)).data?.post;
  check(
    "the viewer comes first when they reacted, then the newest",
    JSON.stringify(asCarol?.topReactors) === JSON.stringify([{ id: carol.id, name: carol.name }, { id: dave.id, name: dave.name }]),
    JSON.stringify(asCarol?.topReactors)
  );
  const asGuest = (await api("GET", `/api/posts/${P.id}`)).data?.post;
  check("guests see the 2 newest", ids(asGuest?.topReactors).join() === [dave.id, carol.id].join(), JSON.stringify(asGuest?.topReactors));
  const inFeed = (await api("GET", `/api/posts?author=${alice.id}`, bob.token)).data?.posts?.find((p) => p.id === P.id);
  check("  also in the feed list (viewer Bob first)", ids(inFeed?.topReactors).join() === [bob.id, dave.id].join(), JSON.stringify(inFeed?.topReactors));
  check("  only id and name", asGuest?.topReactors?.every((t) => Object.keys(t).sort().join() === "id,name"));

  // ---------------------------------------------------------------
  section("Who reacted: list");
  const rl = await api("GET", `/api/posts/${P.id}/reactions`);
  check(
    "newest first, ReactorView shape, counts and total",
    rl.status === 200 && rl.data.reactions.map((r) => r.user.id).join() === [dave.id, carol.id, bob.id].join() &&
      rl.data.reactions[0].type === "inspired" && !!rl.data.reactions[0].createdAt && rl.data.total === 3 &&
      JSON.stringify(rl.data.counts) === JSON.stringify({ love: 1, support: 1, inspired: 1 }) && rl.data.nextCursor === null,
    JSON.stringify(rl.data)
  );
  const rlLove = await api("GET", `/api/posts/${P.id}/reactions?type=love`);
  check("type filter", rlLove.data?.reactions?.length === 1 && rlLove.data.reactions[0].user.id === bob.id && rlLove.data.total === 3, JSON.stringify(rlLove.data));
  check("unknown type → 400", (await api("GET", `/api/posts/${P.id}/reactions?type=angry`)).status === 400);
  // 25 reactions on Bob's post for paging (some with the same time)
  const rbase = Date.now() - 5 * 60 * 1000;
  await PostReaction.insertMany(
    extras.map((u, i) => ({ post: other.id, user: u.id, type: i % 2 ? "love" : "support", createdAt: new Date(rbase + (i < 5 ? 0 : i * 1000)) }))
  );
  await Post.updateOne({ _id: other.id }, { $set: { "reactionCounts.love": 12, "reactionCounts.support": 13 } });
  const rp1 = await api("GET", `/api/posts/${other.id}/reactions`);
  const rp2 = await api("GET", `/api/posts/${other.id}/reactions?cursor=${encodeURIComponent(rp1.data?.nextCursor || "")}`);
  const allR = [...(rp1.data?.reactions || []), ...(rp2.data?.reactions || [])];
  check(
    "pages of 20 + 5, no duplicates, newest first",
    rp1.data?.reactions?.length === 20 && rp2.data?.reactions?.length === 5 && rp2.data.nextCursor === null &&
      new Set(allR.map((r) => r.user.id)).size === 25 &&
      allR.every((r, i, a) => i === 0 || new Date(a[i - 1].createdAt) >= new Date(r.createdAt)),
    `${rp1.data?.reactions?.length} + ${rp2.data?.reactions?.length}`
  );
  const rpLove = await api("GET", `/api/posts/${other.id}/reactions?type=love`);
  check("  filtered: 12 love", rpLove.data?.reactions?.length === 12 && rpLove.data.reactions.every((r) => r.type === "love") && rpLove.data.total === 25);

  // ---------------------------------------------------------------
  section("Reaction notifications (aggregated)");
  let rn = await notes(alice, { title: "New reactions" });
  check(
    "one notification per post, updated in place",
    rn.length === 1 && rn[0].message === `${dave.name} and 2 others reacted to your post` && rn[0].link === `/feed/${P.id}` && !rn[0].isRead,
    JSON.stringify(rn.map((n) => n.message))
  );
  await R(bob, "support"); // switching is not a new reaction
  await R(alice, "love"); // own reaction: no notification
  rn = await notes(alice, { title: "New reactions" });
  check("  switching type or reacting to your own post changes nothing", rn.length === 1 && rn[0].message === `${dave.name} and 2 others reacted to your post`, JSON.stringify(rn.map((n) => n.message)));
  await Notification.updateOne({ _id: rn[0]._id }, { $set: { isRead: true } });
  await R(admin, "love");
  rn = await notes(alice, { title: "New reactions" });
  check(
    "  after it was read, a new one is created",
    rn.length === 2 && rn[1].message === `${admin.name} and 3 others reacted to your post` && !rn[1].isRead && rn[0].isRead,
    JSON.stringify(rn.map((n) => [n.message, n.isRead]))
  );

  // ---------------------------------------------------------------
  section("Who shared");
  await api("POST", `/api/posts/${P.id}/share`, bob.token, { text: "Bob's note" });
  await sleep(15);
  const cs = (await api("POST", `/api/posts/${P.id}/share`, carol.token, {})).data?.post;
  const ds = (await api("POST", `/api/posts/${P.id}/share`, dave.token, { text: "hidden later" })).data?.post;
  await api("PATCH", `/api/admin/posts/${ds.id}`, admin.token, { hidden: true });
  await api("POST", `/api/posts/${P.id}/share-link`);
  await api("POST", `/api/posts/${P.id}/share-link`);
  const sl = await api("GET", `/api/posts/${P.id}/shares`);
  check(
    "visible re-shares, newest first, total, linkShares",
    sl.status === 200 && sl.data.shares.map((s) => s.author.id).join() === [carol.id, bob.id].join() &&
      sl.data.total === 2 && sl.data.linkShares === 2 && sl.data.nextCursor === null,
    JSON.stringify(sl.data)
  );
  check(
    "  ShareView shape",
    sl.data?.shares?.[0]?.id === cs.id && Object.keys(sl.data.shares[0]).sort().join() === "author,createdAt,id,text" && sl.data.shares[1].text === "Bob's note",
    JSON.stringify(sl.data?.shares?.[0])
  );
  // paging over re-shares
  const sbase = Date.now() - 5 * 60 * 1000;
  await Post.insertMany(extras.slice(0, 22).map((u, i) => ({ author: u.id, text: `s${i}`, sharedPost: other.id, createdAt: new Date(sbase + i * 1000) })));
  await Post.updateOne({ _id: other.id }, { $set: { shareCount: 22 } });
  const sp1 = await api("GET", `/api/posts/${other.id}/shares`);
  const sp2 = await api("GET", `/api/posts/${other.id}/shares?cursor=${encodeURIComponent(sp1.data?.nextCursor || "")}`);
  check(
    "  pages of 20 + 2, linkShares never negative",
    sp1.data?.shares?.length === 20 && sp2.data?.shares?.length === 2 && sp2.data.nextCursor === null && sp1.data.total === 22 && sp1.data.linkShares === 0,
    `${sp1.data?.shares?.length} + ${sp2.data?.shares?.length} ${JSON.stringify({ t: sp1.data?.total, l: sp1.data?.linkShares })}`
  );

  // ---------------------------------------------------------------
  section("Replies");
  const C = (u, body, id = P.id) => api("POST", `/api/posts/${id}/comments`, u?.token, body);
  const before = { alice: (await notes(alice)).length, bob: (await notes(bob)).length, carol: (await notes(carol)).length };
  const c1 = (await C(bob, { text: "Top-level from Bob" })).data;
  const C1 = c1?.comment;
  check(
    "a top-level comment: full CommentView",
    C1 && C1.postId === P.id && C1.parentId === null && C1.editedAt === null && Array.isArray(C1.mentions) && C1.likeCount === 0 &&
      C1.likedByMe === false && C1.replyCount === 0 && C1.canEdit === true && C1.canDelete === true && c1.commentCount === 1,
    JSON.stringify(c1)
  );
  let an = (await notes(alice)).slice(before.alice);
  check("  post author: 'commented on your post', link with ?comment=", an.length === 1 && an[0].message === `${bob.name} commented on your post` && an[0].link === `/feed/${P.id}?comment=${C1.id}`, JSON.stringify(an));
  await sleep(10);
  const r1 = (await C(carol, { text: "Reply from Carol", parentId: C1.id })).data;
  const R1 = r1?.comment;
  check("a reply", R1?.parentId === C1.id && r1.commentCount === 2, JSON.stringify(r1));
  const bn = (await notes(bob)).slice(before.bob);
  check("  comment author: 'replied to your comment'", bn.length === 1 && bn[0].message === `${carol.name} replied to your comment` && bn[0].link === `/feed/${P.id}?comment=${R1.id}`, JSON.stringify(bn));
  an = (await notes(alice)).slice(before.alice);
  check("  post author: 'commented on your post'", an.length === 2 && an[1].message === `${carol.name} commented on your post`, JSON.stringify(an.map((n) => n.message)));
  await sleep(10);
  const bob2 = (await notes(bob)).length;
  const r2 = (await C(dave, { text: "Reply to the reply", parentId: R1.id })).data;
  const R2 = r2?.comment;
  check("a reply to a reply is attached to the top-level comment", R2?.parentId === C1.id && r2.commentCount === 3, JSON.stringify(r2));
  const cn = (await notes(carol)).slice(before.carol);
  check("  the reply's author is told", cn.length === 1 && cn[0].message === `${dave.name} replied to your comment`, JSON.stringify(cn));
  check("  and the top-level author too", (await notes(bob)).slice(bob2).map((n) => n.message).join() === `${dave.name} replied to your comment`);
  const top = await api("GET", `/api/posts/${P.id}/comments`);
  check("comment list: top-level only, with replyCount", top.data?.comments?.length === 1 && top.data.comments[0].id === C1.id && top.data.comments[0].replyCount === 2, JSON.stringify(top.data));
  const reps = await api("GET", `/api/posts/${P.id}/comments/${C1.id}/replies`);
  check("replies, oldest first", reps.status === 200 && ids(reps.data.replies).join() === [R1.id, R2.id].join() && reps.data.nextCursor === null && reps.data.replies.every((r) => r.parentId === C1.id), JSON.stringify(reps.data));
  check("  guests: no like/edit/delete", reps.data?.replies?.every((r) => !r.likedByMe && !r.canEdit && !r.canDelete));
  check("post commentCount counts replies", (await api("GET", `/api/posts/${P.id}`)).data?.post?.commentCount === 3);
  check("reply to an unknown comment → 404", (await C(bob, { text: "x", parentId: String(new mongoose.Types.ObjectId()) })).status === 404);
  const otherC = (await C(carol, { text: "On the other post" }, other.id)).data?.comment;
  check("reply to a comment of another post → 404", (await C(bob, { text: "x", parentId: otherC.id })).status === 404);
  check("bad parentId → 400", (await C(bob, { text: "x", parentId: "nope" })).status === 400);
  // paging replies
  const pbase = Date.now() - 60 * 1000;
  await PostComment.insertMany(extras.slice(0, 23).map((u, i) => ({ post: other.id, author: u.id, text: `r${i}`, parent: otherC.id, createdAt: new Date(pbase + (i < 3 ? 0 : i * 100)) })));
  const rr1 = await api("GET", `/api/posts/${other.id}/comments/${otherC.id}/replies`);
  const rr2 = await api("GET", `/api/posts/${other.id}/comments/${otherC.id}/replies?cursor=${encodeURIComponent(rr1.data?.nextCursor || "")}`);
  check("reply pages of 20 + 3, no duplicates", rr1.data?.replies?.length === 20 && rr2.data?.replies?.length === 3 && new Set([...ids(rr1.data.replies), ...ids(rr2.data.replies)]).size === 23);

  // ---------------------------------------------------------------
  section("@mentions");
  const text1 = `Hey @${bob.name.toLowerCase()} and @${dave.name}, also @${eve.name} @${carol.name} @${bob.name}X`;
  const m1 = await C(carol, { text: text1, mentions: [bob.id, dave.id, carol.id, eve.id, mallory.id] });
  check(
    "kept: active users named in the text (case-insensitive), not yourself, not the inactive, not someone not named",
    m1.status === 201 && JSON.stringify(m1.data.comment.mentions) === JSON.stringify([{ id: bob.id, name: bob.name }, { id: dave.id, name: dave.name }]),
    JSON.stringify(m1.data?.comment?.mentions)
  );
  const bobM = await notes(bob, { message: `${carol.name} mentioned you in a comment` });
  check("  mentioned people are notified with the comment link", bobM.length === 1 && bobM[0].link === `/feed/${P.id}?comment=${m1.data.comment.id}`, JSON.stringify(bobM));
  check("  the inactive / unnamed are not", (await Notification.countDocuments({ user: { $in: [eve.id, mallory.id] } })) === 0);
  const partial = await C(carol, { text: `@${bob.name}son hi`, mentions: [bob.id] });
  check("  '@Name' inside a longer word is not a mention", partial.data?.comment?.mentions?.length === 0, JSON.stringify(partial.data?.comment?.mentions));
  const twelve = extras.slice(0, 12);
  const m12 = await C(dave, { text: twelve.map((u) => `@${u.name}`).join(" "), mentions: twelve.map((u) => u.id) });
  check("at most 10 mentions are kept", m12.status === 201 && m12.data.comment.mentions.length === 10 && ids(m12.data.comment.mentions).join() === twelve.slice(0, 10).map((u) => u.id).join(), JSON.stringify(m12.data?.comment?.mentions?.length));
  check("bad mention id → 400", (await C(carol, { text: "hi", mentions: ["xyz"] })).status === 400);
  check("mentions must be a list → 400", (await C(carol, { text: "hi", mentions: bob.id })).status === 400);

  // Priority: one notification per person; mention > reply > comment
  const nb = { alice: (await notes(alice)).length, bob: (await notes(bob)).length, dave: (await notes(dave)).length };
  await C(dave, { text: `@${bob.name} @${alice.name} @${dave.name} see this`, parentId: C1.id, mentions: [bob.id, alice.id, dave.id] });
  const pb = (await notes(bob)).slice(nb.bob);
  const pa = (await notes(alice)).slice(nb.alice);
  check("a mentioned comment author gets only the mention", pb.length === 1 && pb[0].message === `${dave.name} mentioned you in a comment`, JSON.stringify(pb.map((n) => n.message)));
  check("a mentioned post author gets only the mention", pa.length === 1 && pa[0].message === `${dave.name} mentioned you in a comment`, JSON.stringify(pa.map((n) => n.message)));
  check("you are never notified about yourself", (await notes(dave)).length === nb.dave);
  const na = (await notes(alice)).length;
  await C(alice, { text: "Own comment on own post" });
  check("  commenting on your own post does not notify you", (await notes(alice)).length === na);

  // ---------------------------------------------------------------
  section("Editing comments");
  const E = (u, cid, body) => api("PATCH", `/api/posts/${P.id}/comments/${cid}`, u?.token, body);
  check("others cannot edit (403)", (await E(carol, C1.id, { text: "hacked" })).status === 403);
  check("admins cannot edit (403)", (await E(admin, C1.id, { text: "hacked" })).status === 403);
  check("guests cannot edit (401)", (await E(null, C1.id, { text: "hacked" })).status === 401);
  check("empty text → 400", (await E(bob, C1.id, { text: "  " })).status === 400);
  const cb = (await notes(carol)).length;
  const e1 = await E(bob, C1.id, { text: `Edited, thanks @${carol.name}`, mentions: [carol.id] });
  check("author edits: text, editedAt, new mention", e1.status === 200 && e1.data.comment.text === `Edited, thanks @${carol.name}` && !!e1.data.comment.editedAt && ids(e1.data.comment.mentions).join() === carol.id && e1.data.comment.replyCount === 3, JSON.stringify(e1.data));
  const ce = (await notes(carol)).slice(cb);
  check("  the newly mentioned person is notified", ce.length === 1 && ce[0].message === `${bob.name} mentioned you in a comment` && ce[0].link === `/feed/${P.id}?comment=${C1.id}`, JSON.stringify(ce));
  await E(bob, C1.id, { text: `Edited, thanks @${carol.name}!` });
  check("  an existing mention is kept and not notified again", (await notes(carol)).length === cb + 1);
  const e3 = await E(bob, C1.id, { text: "No mentions now" });
  check("  removing the @Name drops the mention", e3.data?.comment?.mentions?.length === 0, JSON.stringify(e3.data?.comment?.mentions));
  check("edit limited to the comment's post (404 elsewhere)", (await api("PATCH", `/api/posts/${other.id}/comments/${C1.id}`, bob.token, { text: "x" })).status === 404);

  // ---------------------------------------------------------------
  section("Comment likes");
  const L = (u, cid, method = "PUT") => api(method, `/api/posts/${P.id}/comments/${cid}/like`, u?.token);
  check("guests cannot like (401)", (await L(null, C1.id)).status === 401);
  let lk = await L(carol, C1.id);
  check("like → liked, count 1", lk.status === 200 && lk.data.liked === true && lk.data.likeCount === 1, JSON.stringify(lk.data));
  lk = await L(carol, C1.id);
  check("  liking again is idempotent", lk.data?.likeCount === 1 && lk.data.liked === true, JSON.stringify(lk.data));
  await L(dave, C1.id);
  await Promise.all([L(admin, C1.id), L(admin, C1.id), L(admin, C1.id)]);
  lk = await L(admin, C1.id);
  check("  concurrent likes count once per person", lk.data?.likeCount === 3 && (await CommentLike.countDocuments({ comment: C1.id })) === 3, JSON.stringify(lk.data));
  const listC = await api("GET", `/api/posts/${P.id}/comments`, carol.token);
  check("  likedByMe for the liker", listC.data?.comments?.find((c) => c.id === C1.id)?.likedByMe === true && listC.data.comments.find((c) => c.id === C1.id).likeCount === 3);
  let ln = await notes(bob, { title: "Comment likes" });
  check("  one aggregated notification for the comment author", ln.length === 1 && ln[0].message === `${admin.name} and 2 others liked your comment` && ln[0].link === `/feed/${P.id}?comment=${C1.id}`, JSON.stringify(ln.map((n) => n.message)));
  lk = await L(carol, C1.id, "DELETE");
  check("unlike → liked false, count 2", lk.data?.liked === false && lk.data.likeCount === 2, JSON.stringify(lk.data));
  lk = await L(carol, C1.id, "DELETE");
  check("  unliking again never goes negative", lk.data?.liked === false && lk.data.likeCount === 2, JSON.stringify(lk.data));
  await L(bob, C1.id);
  ln = await notes(bob, { title: "Comment likes" });
  check("  liking your own comment does not notify you", ln.length === 1 && ln[0].message === `${admin.name} and 2 others liked your comment`, JSON.stringify(ln.map((n) => n.message)));
  await Notification.updateOne({ _id: ln[0]._id }, { $set: { isRead: true } });
  await L(carol, C1.id);
  ln = await notes(bob, { title: "Comment likes" });
  check("  after it was read, a new one is created", ln.length === 2 && ln[1].message === `${carol.name} and 2 others liked your comment`, JSON.stringify(ln.map((n) => n.message)));
  check("unknown comment → 404", (await L(bob, String(new mongoose.Types.ObjectId()))).status === 404);

  // ---------------------------------------------------------------
  section("Deep link: one comment");
  const one = await api("GET", `/api/posts/${P.id}/comments/${R2.id}`);
  check("a reply comes with its top-level parent", one.status === 200 && one.data.comment.id === R2.id && one.data.parent?.id === C1.id, JSON.stringify(one.data));
  const oneTop = await api("GET", `/api/posts/${P.id}/comments/${C1.id}`, carol.token);
  check("  a top-level comment: parent null, viewer flags", oneTop.data?.comment?.id === C1.id && oneTop.data.parent === null && oneTop.data.comment.likedByMe === true, JSON.stringify(oneTop.data));
  check("  unknown → 404", (await api("GET", `/api/posts/${P.id}/comments/${new mongoose.Types.ObjectId()}`)).status === 404);
  check("  another post's comment → 404", (await api("GET", `/api/posts/${P.id}/comments/${otherC.id}`)).status === 404);
  check("  bad id → 400", (await api("GET", `/api/posts/${P.id}/comments/zzz`)).status === 400);

  // ---------------------------------------------------------------
  section("Mentionable people");
  const M = (u, q = "") => api("GET", `/api/posts/${P.id}/mentionable?q=${encodeURIComponent(q)}`, u?.token);
  check("guests → 401", (await M(null, "ZZ")).status === 401);
  const mn = await M(dave, "");
  const participants = [alice.id, bob.id, carol.id, admin.id];
  check(
    "empty q: people on the post (not you), post author first",
    mn.status === 200 && mn.data.users[0]?.id === alice.id && ids(mn.data.users).sort().join() === [...participants].sort().join(),
    JSON.stringify(mn.data?.users?.map((u) => u.name))
  );
  check("  only id, name, avatar", mn.data?.users?.every((u) => Object.keys(u).sort().join() === "avatar,id,name"));
  const mq = await M(dave, "ZZ Feed2");
  const mqIds = ids(mq.data?.users);
  check(
    "q ≥ 2: participants first, then other people whose name starts with q; at most 8",
    mq.status === 200 && mqIds.length === 8 && mqIds.slice(0, 4).sort().join() === [...participants].sort().join() &&
      mqIds.slice(4).every((id) => !participants.includes(id)) && !mqIds.includes(dave.id) && !mqIds.includes(eve.id),
    JSON.stringify(mq.data?.users?.map((u) => u.name))
  );
  const mc = await M(dave, `bob ${RUN}`);
  check("  participant match is 'contains', case-insensitive", ids(mc.data?.users).join() === bob.id, JSON.stringify(mc.data?.users));
  const m1c = await M(dave, "Z");
  check("  q of 1 character: participants only", ids(m1c.data?.users).every((id) => participants.includes(id)), JSON.stringify(m1c.data?.users?.map((u) => u.name)));
  const mEve = await M(dave, eve.name);
  check("  deactivated users never show", !ids(mEve.data?.users).includes(eve.id));
  const mMal = await M(dave, mallory.name);
  check("  a non-participant found by name prefix", ids(mMal.data?.users).join() === mallory.id, JSON.stringify(mMal.data?.users));
  check("  q longer than 50 → 400", (await M(dave, "x".repeat(51))).status === 400);

  // ---------------------------------------------------------------
  section("A person's posts page");
  const au = await api("GET", `/api/posts/authors/${alice.id}`);
  check(
    "author header: AuthorBrief + postCount",
    au.status === 200 && au.data.author.id === alice.id && au.data.author.name === alice.name && au.data.author.isDonor === true && au.data.postCount === 1,
    JSON.stringify(au.data)
  );
  const hiddenOwn = (await api("POST", "/api/posts", alice.token, { text: "will be hidden" })).data?.post;
  await api("PATCH", `/api/admin/posts/${hiddenOwn.id}`, admin.token, { hidden: true });
  check("  hidden posts are not counted for others", (await api("GET", `/api/posts/authors/${alice.id}`, bob.token)).data?.postCount === 1);
  check("  but are for the author", (await api("GET", `/api/posts/authors/${alice.id}`, alice.token)).data?.postCount === 2);
  check("  unknown user → 404", (await api("GET", `/api/posts/authors/${new mongoose.Types.ObjectId()}`)).status === 404);
  check("  bad id → 400", (await api("GET", "/api/posts/authors/nope")).status === 400);

  // ---------------------------------------------------------------
  section("Live updates (Socket.IO)");
  if (!ioClient) {
    check("socket.io-client is available for the live test", false, "not found in client/node_modules or server/node_modules");
  } else {
    let guestRefused = false;
    try {
      await connect(null);
    } catch (err) {
      guestRefused = /unauthorized/.test(err.message);
    }
    check("a socket without a token is refused", guestRefused);
    const sb = await connect(bob.token);
    const sc = await connect(carol.token);
    const ack = await emitAck(sb, "post:watch", { postIds: [P.id, "not-an-id", { $gt: "" }, P.id] });
    check("post:watch joins valid ids only (ack)", ack?.watching === 1, JSON.stringify(ack));
    await emitAck(sc, "post:watch", { postIds: [P.id] });
    const hiddenAck = await emitAck(sc, "post:watch", { postIds: [hiddenOwn.id] });
    check("  a hidden post cannot be watched", hiddenAck?.watching === 1, JSON.stringify(hiddenAck));

    const live = (await C(dave, { text: "Live comment" })).data?.comment;
    const gotB = await waitFor(sb, "comment:new", (d) => String(d.comment?.id) === live.id);
    const gotC = await waitFor(sc, "comment:new", (d) => String(d.comment?.id) === live.id);
    check(
      "comment:new reaches every watcher, viewer-neutral",
      gotB && gotC && gotB.postId === P.id && gotB.comment.text === "Live comment" && gotB.comment.author?.id === dave.id &&
        gotB.comment.likedByMe === false && gotB.comment.canEdit === false && gotB.comment.canDelete === false,
      JSON.stringify(gotB)
    );
    const commentCountNow = (await Post.findById(P.id).lean()).commentCount;
    const act2 = await waitFor(sb, "post:activity", (d) => d.postId === P.id && d.commentCount === commentCountNow);
    check(
      "post:activity after the comment",
      act2 && typeof act2.reactionTotal === "number" && act2.reactionCounts && typeof act2.shareCount === "number",
      JSON.stringify(act2)
    );
    sb.events.length = 0;
    await R(carol, "love"); // carol switches support → love
    const actR = await waitFor(sb, "post:activity", (d) => d.postId === P.id && d.reactionCounts?.love >= 1);
    const dbP = await Post.findById(P.id).lean();
    check("post:activity after a reaction (live counts)", actR && actR.reactionCounts.love === dbP.reactionCounts.love && actR.reactionTotal === 5, JSON.stringify(actR));
    await L(alice, live.id);
    const liked = await waitFor(sc, "comment:liked", (d) => String(d.commentId) === live.id);
    check("comment:liked", liked && liked.likeCount === 1 && liked.postId === P.id, JSON.stringify(liked));
    const rlive = (await C(carol, { text: "Live reply", parentId: live.id })).data?.comment;
    const gotReply = await waitFor(sb, "comment:new", (d) => String(d.comment?.id) === rlive.id);
    check("  replies arrive too, with parentId", String(gotReply?.comment?.parentId) === live.id, JSON.stringify(gotReply));
    await api("DELETE", `/api/posts/${P.id}/comments/${rlive.id}`, carol.token);
    const delR = await waitFor(sb, "comment:deleted", (d) => String(d.commentId) === rlive.id);
    check("comment:deleted (reply) carries parentId", delR && delR.postId === P.id && String(delR.parentId) === live.id, JSON.stringify(delR));

    const un = await emitAck(sc, "post:unwatch", { postIds: [P.id] });
    check("post:unwatch", un?.watching === 0, JSON.stringify(un));
    sc.events.length = 0;
    await api("DELETE", `/api/posts/${P.id}/comments/${live.id}`, dave.token);
    const delB = await waitFor(sb, "comment:deleted", (d) => String(d.commentId) === live.id);
    check("  watchers still get comment:deleted (parentId null)", delB && delB.parentId === null, JSON.stringify(delB));
    await sleep(300);
    check("  the unwatched socket gets nothing", !sc.events.some((e) => e.event.startsWith("comment:") || e.event === "post:activity"), JSON.stringify(sc.events.map((e) => e.event)));

    // At most 100 watched posts per socket
    const many = await Post.insertMany(Array.from({ length: 110 }, (_, i) => ({ author: mallory.id, text: `w${i}` })));
    const capAck = await emitAck(sc, "post:watch", { postIds: many.map((p) => String(p._id)) });
    check("at most 100 watched posts per socket", capAck?.watching === 100, JSON.stringify(capAck));
    const capAck2 = await emitAck(sc, "post:watch", { postIds: [P.id] });
    check("  no more once full", capAck2?.watching === 100, JSON.stringify(capAck2));
  }

  // ---------------------------------------------------------------
  section("Deleting comments (cascade)");
  const cntReal = async (postId) => PostComment.countDocuments({ post: postId });
  const before1 = (await Post.findById(P.id).lean()).commentCount;
  check("commentCount matches the stored comments", before1 === (await cntReal(P.id)), `${before1} vs ${await cntReal(P.id)}`);
  await L(alice, R1.id);
  const d1 = await api("DELETE", `/api/posts/${P.id}/comments/${R1.id}`, carol.token);
  const c1After = await PostComment.findById(C1.id).lean();
  check("deleting a reply: commentCount −1, parent replyCount −1, its likes gone", d1.status === 200 && d1.data.commentCount === before1 - 1 && c1After.replyCount === 2 && (await CommentLike.countDocuments({ comment: R1.id })) === 0, JSON.stringify({ d: d1.data, rc: c1After.replyCount }));
  const replyIds = (await PostComment.find({ parent: C1.id }).lean()).map((r) => r._id);
  await L(carol, R2.id);
  const d2 = await api("DELETE", `/api/posts/${P.id}/comments/${C1.id}`, admin.token);
  check(
    "deleting a top-level comment removes its replies and their likes",
    d2.status === 200 && d2.data.commentCount === before1 - 4 && (await PostComment.countDocuments({ _id: { $in: [C1.id, ...replyIds] } })) === 0 &&
      (await CommentLike.countDocuments({ comment: { $in: [C1.id, ...replyIds] } })) === 0,
    JSON.stringify(d2.data)
  );
  check("  commentCount still matches", d2.data?.commentCount === (await cntReal(P.id)));
  check("  replies of a deleted comment → 404", (await api("GET", `/api/posts/${P.id}/comments/${C1.id}/replies`)).status === 404);

  // Deleting the post removes the comment likes too
  const extraC = (await C(bob, { text: "to be liked" })).data?.comment;
  await L(carol, extraC.id);
  const dp = await api("DELETE", `/api/posts/${P.id}`, alice.token);
  check("deleting a post removes its comments and comment likes", dp.status === 200 && (await CommentLike.countDocuments({ post: P.id })) === 0 && (await cntReal(P.id)) === 0);

  // ---------------------------------------------------------------
  section("Privacy");
  const feedBodies = bodies.filter((b) => /\/api\/(admin\/)?posts/.test(b.path));
  const leaks = feedBodies.filter((b) => created.phones.some((p) => b.text.includes(p)) || created.emails.some((e) => b.text.includes(e)) || /"(phone|email)"\s*:/.test(b.text));
  check(`no phone numbers or emails in any of ${feedBodies.length} feed responses`, leaks.length === 0, leaks.map((l) => l.path).slice(0, 5).join(", "));
  const sockLeaks = sockets.flatMap((s) => s.events || []).filter((e) => /"(phone|email)"\s*:/.test(JSON.stringify(e.data)));
  check("  nor in socket events", sockLeaks.length === 0);
};

try {
  await run();
} catch (err) {
  failed++;
  console.error("\n💥 Test run aborted:", err.message);
} finally {
  for (const s of sockets) s.close();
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
    const u = await User.deleteMany({ _id: { $in: users }, name: /^ZZ Feed2 / });
    console.log(`\n🧹 Test data removed: ${u.deletedCount} users, ${p.deletedCount} posts`);
    await mongoose.disconnect();
  }
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
  setTimeout(() => process.exit(process.exitCode), 500).unref();
}
