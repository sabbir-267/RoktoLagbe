import { api } from "./api";

// The signed-in user's chat with Rokto Lagbe Support
export const getMySupport = (params) => api.get("/support", { params }).then((r) => r.data);
export const getMySupportUnread = () => api.get("/support/unread").then((r) => r.data);
export const sendToSupport = (text) => api.post("/support/messages", { text }).then((r) => r.data);
export const markSupportRead = () => api.patch("/support/read").then((r) => r.data);

// Admins
export const listSupportThreads = (params) => api.get("/support/admin/threads", { params }).then((r) => r.data);
export const getSupportAdminUnread = () => api.get("/support/admin/unread").then((r) => r.data);
export const getSupportThread = (id, params) => api.get(`/support/admin/threads/${id}`, { params }).then((r) => r.data);
export const replyToSupportThread = (id, text) => api.post(`/support/admin/threads/${id}/messages`, { text }).then((r) => r.data);
export const markSupportThreadRead = (id) => api.patch(`/support/admin/threads/${id}/read`).then((r) => r.data);
export const setSupportThreadStatus = (id, status) =>
  api.patch(`/support/admin/threads/${id}/status`, { status }).then((r) => r.data);
