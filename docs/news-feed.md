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
