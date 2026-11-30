# News feed ("Stories") – design and API contract

A social-media style feed where registered users share donation experiences, thank-yous and
awareness posts. Everyone (even guests) can **read**; logged-in users can **post, react, comment,
share and report**. Plain text only (React escapes it; no HTML/markdown), plus one optional photo.

## Models

### Post (`posts`)
| field | type | notes |
|---|---|---|
| author | ObjectId User | required, indexed |
| kind | String enum | `experience` (default), `thanks`, `awareness`, `question` |
| text | String | 0–2000 chars, trimmed. Required unless the post is a share (`sharedPost`) or has a photo |
| image | String | site path of the photo, `/api/posts/images/<imageId>` or absent |
| sharedPost | ObjectId Post | set when this post re-shares another post (a share may add its own `text`) |
| reactionCounts | { love: Number, support: Number, inspired: Number } | default 0 each (denormalized) |
| commentCount | Number | default 0 |
| shareCount | Number | default 0 (re-shares to the feed + external share clicks) |
| hidden | Boolean | default false – hidden by an admin (author still sees it, marked hidden) |
| reportCount | Number | default 0 |
| editedAt | Date | set when the author edits the text |
| timestamps | | index `{ createdAt: -1, _id: -1 }` for the feed |

Sharing a share re-shares the **original** (`sharedPost` always points at an original post).
If the original is deleted, shares show "This post is no longer available".

### PostImage (`postimages`) — like `models/Avatar.js`
`{ owner: ObjectId User, data: Buffer, contentType: jpeg|png|webp, post?: ObjectId Post }`.
Upload first (`POST /api/posts/images`, raw bytes ≤ 600 KB, content-sniffed like avatars), get
`{ image: "/api/posts/images/<id>" }`, then create the post with that path. The browser resizes to
max 1280 px (longest side), WebP/JPEG ~0.82. Images not attached to a post within 24 h may be
removed (optional cleanup). Served with `Cross-Origin-Resource-Policy: cross-origin`,
`Cache-Control: public, max-age=31536000, immutable`.

### PostReaction (`postreactions`)
`{ post, user, type: "love" | "support" | "inspired" }`, unique `{ post, user }` (one reaction per
user per post; choosing another type switches it; choosing the same type again removes it).

### PostComment (`postcomments`)
`{ post, author, text: 1–1000 chars }`, timestamps, index `{ post: 1, createdAt: 1 }`. Flat (no replies).

### PostReport (`postreports`)
`{ post, reporter, reason: "spam" | "abuse" | "false_info" | "selling_blood" | "other", note?: ≤300 }`,
unique `{ post, reporter }`. Increments `Post.reportCount`.

## Shapes
- `AuthorBrief = { id, name, avatar, role, isDonor? }` (never phone/email)
- `PostView = { id, kind, text, image, createdAt, editedAt, author: AuthorBrief,
   reactionCounts, reactionTotal, myReaction: type|null, commentCount, shareCount,
   sharedPost: PostView(without its own sharedPost)|{ id, unavailable: true }|null,
   hidden (only for author/admin), canEdit, canDelete, reportedByMe }`
- `CommentView = { id, text, createdAt, author: AuthorBrief, canDelete }`

## API (`/api/posts`, JSON `{ success, ... }`)
| method & path | who | notes |
|---|---|---|
| `GET /api/posts?cursor=&limit=&author=&kind=` | anyone (`optionalAuth`) | newest first, `limit` 1–20 (default 10); returns `{ posts: [PostView], nextCursor }`. Cursor = opaque string of the last post's createdAt+id. Hidden posts excluded (except the viewer's own). `author` = user id (profile feed). |
| `GET /api/posts/:id` | anyone | `{ post: PostView }`; 404 if hidden (unless author/admin) or deleted |
| `POST /api/posts` | logged in | `{ kind?, text?, image? }` → 201 `{ post }`. Limit 10 posts/hour/user. `image` must be an uploaded PostImage path owned by the caller. |
| `PATCH /api/posts/:id` | author | `{ text?, kind? }` → `{ post }`, sets `editedAt` |
| `DELETE /api/posts/:id` | author or admin | deletes post, its comments, reactions, reports, image; shares of it then show unavailable |
| `POST /api/posts/images` | logged in | raw image body → `{ image }`; 20 uploads/hour |
| `GET /api/posts/images/:id` | anyone | the bytes |
| `PUT /api/posts/:id/reaction` | logged in | `{ type }` → `{ myReaction, reactionCounts, reactionTotal }` (toggle/switch rules above). 120/min/user |
| `DELETE /api/posts/:id/reaction` | logged in | remove own reaction → same shape |
| `GET /api/posts/:id/comments?cursor=` | anyone | oldest first, 20 per page → `{ comments, nextCursor }` |
| `POST /api/posts/:id/comments` | logged in | `{ text }` → 201 `{ comment, commentCount }`. 30/10 min/user |
| `DELETE /api/posts/:id/comments/:commentId` | comment author, post author or admin | → `{ commentCount }` |
| `POST /api/posts/:id/share` | logged in | `{ text? }` re-share to the feed → 201 `{ post }` (the new share post); increments the original's `shareCount`. Counts toward the post limit. |
| `POST /api/posts/:id/share-link` | anyone | external share click (copy link / native share) → `{ shareCount }`; limited per IP |
| `POST /api/posts/:id/report` | logged in, not own post | `{ reason, note? }` → `{ success }`; 409 if already reported |
| `GET /api/admin/posts?status=reported|hidden|all&page=` | admin | moderation list `{ posts: [PostView + { reportCount, reports: [{ reason, note, reporter: {name}, createdAt }] }], total, page, pages }` |
| `PATCH /api/admin/posts/:id` | admin | `{ hidden: boolean }` → `{ post }`; hiding notifies the author |

Notifications (type **`"feed"`** added to the Notification enum, with `link: "/feed/<postId>"`):
- post author on a new comment (not their own): "<name> commented on your post"
- post author on a re-share: "<name> shared your post"
- reactions do **not** notify (too noisy).
Send via `Notification.create` + `emitToUser(user, "notification:new", {...})`.

Real time (optional, nice to have): none required; the client refreshes counts after its own actions.

## Client
- `/feed` (public): composer at the top for logged-in users (kind chips, textarea with counter,
  add photo, Post), then an infinite-scroll list of post cards (IntersectionObserver + `nextCursor`),
  "New posts" pull-to-refresh button at top. Guests see a "Log in to share your story" prompt.
- Post card: avatar, name, role/"Donor" badge, kind chip, time ago, "edited", text (preserve line
  breaks, "See more" over ~6 lines), photo (click to view large), embedded shared post card,
  counts row (top reactions + total, N comments, N shares), action bar: **React** (tap = ❤️ love;
  long-press/hover or a small picker shows ❤️ Love, 🤝 Support, ✨ Inspired), **Comment** (expands
  comments inline with a box), **Share** (menu: "Share to feed" with optional text dialog,
  "Copy link", native "Share…" via `navigator.share` when available, WhatsApp/Facebook links),
  overflow menu: Edit / Delete (own), Report (others).
- `/feed/:id`: single post page with comments open (the shareable link target).
- Navbar: "Feed" / "ফিড" link; footer link; notifications of type `feed` open `link`.
- Admin portal: "Posts" tab – reported/hidden posts, hide/unhide, delete.
- All text English + Bangla (`useT`), mobile-first, uses `UserAvatar`, existing card styles.

---

# Part 2 – who reacted, replies & @mentions, comment likes, live updates

## Data changes
- **PostComment** gains: `parent` (ObjectId PostComment | null – top-level comments have none; a reply to a
  reply is attached to the same top-level comment), `mentions: [ObjectId User]` (≤ 10), `likeCount` (default 0),
  `replyCount` (default 0, top-level only), `editedAt`. Index `{ post: 1, parent: 1, createdAt: 1 }`.
  `Post.commentCount` counts top-level comments **and** replies.
- **CommentLike** (`commentlikes`): `{ comment, user }`, unique `{ comment, user }`.
- Notification `link` may carry a query: `/feed/<postId>?comment=<commentId>` (already a valid site path).

## Shapes (additions)
- `PostView` adds `topReactors: [{ id, name }]` – up to 2 people who reacted, the viewer first if they reacted,
  then newest. The card shows "❤️🤝 You and Tisha", "Tisha and 3 others", etc.
- `CommentView = { id, postId, parentId|null, text, createdAt, editedAt, author: AuthorBrief,
   mentions: [{ id, name }], likeCount, likedByMe, replyCount, canEdit, canDelete }`
- `ReactorView = { user: AuthorBrief, type, createdAt }`
- `ShareView = { id (the share post id), text, createdAt, author: AuthorBrief }`

## API (additions/changes, all under `/api/posts`)
| method & path | who | notes |
|---|---|---|
| `GET /:id/reactions?type=&cursor=` | anyone | newest first, 20/page → `{ reactions: [ReactorView], counts: reactionCounts, total, nextCursor }`; `type` filters one reaction |
| `GET /:id/shares?cursor=` | anyone | re-shares that are visible (not hidden), newest first, 20/page → `{ shares: [ShareView], total, linkShares, nextCursor }` where `linkShares = max(0, shareCount − re-share count)` |
| `GET /:id/comments?cursor=` | anyone | **top-level only** now (oldest first, 20/page) → `{ comments: [CommentView], nextCursor }` |
| `GET /:id/comments/:commentId/replies?cursor=` | anyone | replies of a top-level comment, oldest first, 20/page → `{ replies: [CommentView], nextCursor }` |
| `GET /:id/comments/:commentId` | anyone | one comment (+ its top-level parent if it is a reply) → `{ comment, parent|null }` – used by deep links `?comment=` |
| `POST /:id/comments` | logged in | `{ text, parentId?, mentions?: [userId] }` → 201 `{ comment, commentCount }`. `parentId` of a reply is normalized to its top-level comment; parent `replyCount` +1. Mentions kept only for existing active users whose `@Name` appears in the text (case-insensitive), max 10, never the author themself. |
| `PATCH /:id/comments/:commentId` | comment author | `{ text, mentions? }` → `{ comment }`, sets `editedAt`; newly added mentions are notified |
| `DELETE /:id/comments/:commentId` | comment author, post author, admin | deleting a top-level comment also deletes its replies (+ their likes); counts adjusted → `{ commentCount }` |
| `PUT /:id/comments/:commentId/like` | logged in | → `{ liked: true, likeCount }` (idempotent) |
| `DELETE /:id/comments/:commentId/like` | logged in | → `{ liked: false, likeCount }` |
| `GET /:id/mentionable?q=` | logged in | up to 8 `{ id, name, avatar }`: people on this post first (author, commenters, reactors) matching `q` (name contains, case-insensitive), then other active users whose name starts with `q` (only when `q` ≥ 2 chars). Never phone/email. |
| `GET /api/posts/authors/:userId` | anyone | `{ author: AuthorBrief, postCount }` (visible posts only) – header for a user's posts page |

## Notifications (type `feed`; never notify yourself; one notification per person per action, priority mention > reply > comment)
- Mentioned in a comment/reply: "<name> mentioned you in a comment" → link `/feed/<postId>?comment=<commentId>`
- Reply to your comment: "<name> replied to your comment" → same link
- Comment on your post: "<name> commented on your post" (existing) → same link
- Reactions on your post: **one** unread notification per post, updated in place: "<name> reacted to your post" /
  "<name> and N others reacted to your post" (N = total reactions − 1). If the existing one was already read, a new one is created.
- Like on your comment: same aggregation per comment: "<name> liked your comment" / "... and N others liked your comment".
- Re-share (existing) → link `/feed/<originalId>`.

## Live updates (Socket.IO, logged-in users only – the chat socket already exists)
- Client → server: `post:watch` `{ postIds: [id…] }` and `post:unwatch` `{ postIds }`. Server joins/leaves rooms
  `post:<id>` for valid ObjectIds only, at most 100 watched posts per socket.
- Server → room `post:<id>` after any change:
  - `post:activity` `{ postId, reactionCounts, reactionTotal, commentCount, shareCount }`
  - `comment:new` `{ postId, comment: CommentView }` – viewer-neutral (`likedByMe:false, canEdit:false, canDelete:false`);
    the receiving client sets `canEdit/canDelete` itself (own comment, own post, admin).
  - `comment:deleted` `{ postId, commentId, parentId }`
  - `comment:liked` `{ postId, commentId, likeCount }`

## Client
- **Who reacted**: the counts row shows reaction icons + "You and Tisha" / "Tisha and 3 others"; clicking it opens a
  dialog with tabs All · ❤️ n · 🤝 n · ✨ n listing people (avatar, name → their posts page, reaction icon), infinite scroll.
- **Who shared**: "N shares" opens a dialog listing re-shares (avatar, name, their note, time, link to the share) plus
  "and N people shared the link". **Comments count** opens the comments.
- **Comments like social media**: each comment shows avatar, name (link), text with `@mentions` highlighted as links,
  time, "edited", **Like** (count; filled when liked), **Reply**, and Edit/Delete in a small menu. Replies are indented
  under the top-level comment with "View N replies" / "Hide replies". Reply opens a box pre-filled with `@Name `
  (that person added to mentions). Typing `@` in any comment box opens a suggestion list (`mentionable`, debounced)
  – choosing inserts `@Full Name ` and records the id; mentions whose text was deleted are dropped before sending.
- **Deep links**: `/feed/:id?comment=<cid>` opens the post with comments, loads that comment (and its parent's
  replies if it is a reply), scrolls to it and highlights it briefly.
- **People's posts page**: `/feed/user/:userId` – header (avatar, name, role/donor badge, post count) + their posts
  (infinite scroll, same cards). Author names everywhere link here.
- **Live**: every rendered post card is watched while mounted (logged-in users); counts update live; new comments and
  replies appear in open comment lists (dedupe by id), deletions/likes update live.
- All text English + Bangla.
