import { api } from "./api";

// News feed ("Stories"). See docs/news-feed.md for the API contract.
export const POST_KINDS = ["experience", "thanks", "awareness", "question"];
export const REACTIONS = ["love", "support", "inspired"];
export const REPORT_REASONS = ["spam", "abuse", "false_info", "selling_blood", "other"];
export const POST_TEXT_MAX = 2000;
export const COMMENT_TEXT_MAX = 1000;
export const REPORT_NOTE_MAX = 300;

// params: { cursor?, limit?, author?, kind? } → { posts, nextCursor }
export const listPosts = (params) => api.get("/posts", { params }).then((r) => r.data);

export const getPost = (id) => api.get(`/posts/${id}`).then((r) => r.data);

// body: { kind?, text?, image? } → { post }
export const createPost = (body) => api.post("/posts", body).then((r) => r.data);

// body: { text?, kind? } → { post }
export const updatePost = (id, body) => api.patch(`/posts/${id}`, body).then((r) => r.data);

export const deletePost = (id) => api.delete(`/posts/${id}`).then((r) => r.data);

// Sends the already-resized photo as raw bytes (see utils/imageResize.js) → { image }
export const uploadPostImage = (blob) =>
  api.post("/posts/images", blob, { headers: { "Content-Type": blob.type } }).then((r) => r.data);

// → { myReaction, reactionCounts, reactionTotal }
export const reactToPost = (id, type) => api.put(`/posts/${id}/reaction`, { type }).then((r) => r.data);
export const removeReaction = (id) => api.delete(`/posts/${id}/reaction`).then((r) => r.data);

// → { comments, nextCursor }
export const listComments = (id, cursor) =>
  api.get(`/posts/${id}/comments`, { params: cursor ? { cursor } : {} }).then((r) => r.data);

// body: { text, parentId?, mentions?: [userId] } → { comment, commentCount }
export const addComment = (id, body) => api.post(`/posts/${id}/comments`, body).then((r) => r.data);

// body: { text, mentions? } → { comment }
export const editComment = (id, commentId, body) =>
  api.patch(`/posts/${id}/comments/${commentId}`, body).then((r) => r.data);

// Replies of a top-level comment → { replies, nextCursor }
export const listReplies = (id, commentId, cursor) =>
  api.get(`/posts/${id}/comments/${commentId}/replies`, { params: cursor ? { cursor } : {} }).then((r) => r.data);

// One comment (+ its top-level parent when it is a reply) → { comment, parent }
export const getComment = (id, commentId) => api.get(`/posts/${id}/comments/${commentId}`).then((r) => r.data);

// → { liked, likeCount }
export const likeComment = (id, commentId) => api.put(`/posts/${id}/comments/${commentId}/like`).then((r) => r.data);
export const unlikeComment = (id, commentId) => api.delete(`/posts/${id}/comments/${commentId}/like`).then((r) => r.data);

// People to @mention under a post → { users: [{ id, name, avatar }] } (up to 8)
export const getMentionable = (id, q, signal) =>
  api.get(`/posts/${id}/mentionable`, { params: { q }, signal }).then((r) => r.data);

// Who reacted → { reactions: [{ user, type, createdAt }], counts, total, nextCursor }
export const listReactions = (id, { type, cursor } = {}) => {
  const params = {};
  if (type) params.type = type;
  if (cursor) params.cursor = cursor;
  return api.get(`/posts/${id}/reactions`, { params }).then((r) => r.data);
};

// Who re-shared → { shares: [{ id, text, createdAt, author }], total, linkShares, nextCursor }
export const listShares = (id, cursor) =>
  api.get(`/posts/${id}/shares`, { params: cursor ? { cursor } : {} }).then((r) => r.data);

// Header of a person's posts page → { author, postCount }
export const getPostAuthor = (userId) => api.get(`/posts/authors/${userId}`).then((r) => r.data);

// → { commentCount }
export const deleteComment = (id, commentId) => api.delete(`/posts/${id}/comments/${commentId}`).then((r) => r.data);

// Re-share to the feed → { post } (the new share post)
export const sharePost = (id, text) => api.post(`/posts/${id}/share`, text ? { text } : {}).then((r) => r.data);

// Counts an external share (copy link, native share, WhatsApp, Facebook) → { shareCount }
export const trackShareLink = (id) => api.post(`/posts/${id}/share-link`).then((r) => r.data);

// body: { reason, note? }
export const reportPost = (id, body) => api.post(`/posts/${id}/report`, body).then((r) => r.data);

// Admin moderation
export const adminListPosts = (params) => api.get("/admin/posts", { params }).then((r) => r.data);
export const adminSetPostHidden = (id, hidden) => api.patch(`/admin/posts/${id}`, { hidden }).then((r) => r.data);
