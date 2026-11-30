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

// → { comment, commentCount }
export const addComment = (id, text) => api.post(`/posts/${id}/comments`, { text }).then((r) => r.data);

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
