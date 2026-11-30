import { API_ORIGIN } from "../services/api";
import { REACTIONS } from "../services/posts";

// Post photos are stored as the site path "/api/posts/images/<id>" (served by the API, which may
// live on another address in production), so prefix the API origin like avatars do.
export const postImageSrc = (url) => {
  if (!url || typeof url !== "string") return null;
  if (url.startsWith("/api/")) return `${API_ORIGIN}${url}`;
  return /^https:\/\//.test(url) ? url : null;
};

export const REACTION_EMOJI = { love: "❤️", support: "🤝", inspired: "✨" };

export const KIND_CHIP = {
  experience: "bg-red-50 text-brand-red",
  thanks: "bg-green-50 text-green-700",
  awareness: "bg-blue-50 text-brand-blue",
  question: "bg-amber-50 text-amber-700",
};

// The public link of a post (what is copied or shared)
export const postUrl = (id) => `${window.location.origin}/feed/${id}`;

// "Just now", "5 min ago", "3 hours ago", "2 days ago", then a plain date (keys in i18n/feed.js)
export function timeAgo(value, t, date) {
  if (!value) return "";
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return t("justNow");
  if (minutes < 60) return t("minAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("daysAgo", { count: days });
  return date(value);
}

// Adds posts to a list, skipping ones already in it (pages can overlap when new posts arrive)
export function mergePosts(list, more) {
  const seen = new Set(list.map((p) => p.id));
  const out = [...list];
  for (const p of more || []) {
    if (p && p.id && !seen.has(p.id)) {
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

export const countsOf = (post) => {
  const c = post?.reactionCounts || {};
  return { love: c.love || 0, support: c.support || 0, inspired: c.inspired || 0 };
};

// What the post looks like right after the viewer picks `type` (null = remove), before the
// server answers. Picking the reaction you already have removes it (same rule as the server).
export function applyReaction(post, type) {
  const counts = countsOf(post);
  const prev = post.myReaction || null;
  const next = type && type !== prev ? type : null;
  if (prev) counts[prev] = Math.max(0, counts[prev] - 1);
  if (next) counts[next] += 1;
  return {
    ...post,
    myReaction: next,
    reactionCounts: counts,
    reactionTotal: REACTIONS.reduce((s, r) => s + counts[r], 0),
  };
}

// The (up to) three reactions with the most votes, for the counts row
export const topReactions = (post) =>
  REACTIONS.map((r) => [r, countsOf(post)[r]])
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([r]) => r);

// An error message for a toast: our own words for "offline" and "too many", else the server's
export function feedError(err, t) {
  if (!err?.response) return t("common:serverDown");
  if (err.response.status === 429) return t("tooMany");
  return err.response.data?.message || t("somethingWrong");
}
