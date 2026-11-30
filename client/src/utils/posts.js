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
// `me` ({ id, name }) keeps the "You and Tisha" names (topReactors) in step.
export function applyReaction(post, type, me) {
  const counts = countsOf(post);
  const prev = post.myReaction || null;
  const next = type && type !== prev ? type : null;
  if (prev) counts[prev] = Math.max(0, counts[prev] - 1);
  if (next) counts[next] += 1;
  const out = {
    ...post,
    myReaction: next,
    reactionCounts: counts,
    reactionTotal: REACTIONS.reduce((s, r) => s + counts[r], 0),
  };
  if (me?.id && Array.isArray(post.topReactors)) {
    const others = post.topReactors.filter((r) => r && r.id !== me.id);
    out.topReactors = next ? [{ id: me.id, name: me.name }, ...others].slice(0, 2) : others;
  }
  return out;
}

// "You and Tisha", "Tisha", "Tisha and 3 others" (null when there are no names to show)
export function reactorsSummary(post, viewerId, t) {
  const total = post.reactionTotal ?? REACTIONS.reduce((s, r) => s + countsOf(post)[r], 0);
  const people = (Array.isArray(post.topReactors) ? post.topReactors : []).filter((r) => r && r.name);
  if (!total || people.length === 0) return null;
  const names = people.map((r) => (viewerId && r.id === viewerId ? t("you") : r.name));
  if (names.length >= 2 && total === 2) return t("reactorsTwo", { a: names[0], b: names[1] });
  if (total <= 1) return names[0];
  return t("reactorsOthers", { a: names[0], count: total - 1 });
}

// Adds or replaces items by id (keeps the order; new ones go at the end)
export function upsertById(list, items) {
  const out = [...list];
  for (const item of items || []) {
    if (!item?.id) continue;
    const i = out.findIndex((x) => x.id === item.id);
    if (i === -1) out.push(item);
    else out[i] = { ...out[i], ...item };
  }
  return out;
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Splits comment text into plain strings and { mention: { id, name }, text } parts, matching
// "@Name" for the people recorded in `mentions` (longest names first, case-insensitive).
export function splitMentions(text, mentions) {
  const list = (mentions || []).filter((m) => m?.id && m?.name);
  if (!text || list.length === 0) return [text || ""];
  const byName = new Map(list.map((m) => [m.name.toLowerCase(), m]));
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const re = new RegExp(`@(${names.join("|")})`, "gi");
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push({ mention: byName.get(m[1].toLowerCase()), text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// Keeps only the mentions whose "@Name" is still in the text
export const keptMentions = (text, mentions) => {
  const lower = (text || "").toLowerCase();
  return (mentions || []).filter((m) => m?.id && m?.name && lower.includes(`@${m.name.toLowerCase()}`));
};

// The site path of a person's posts page
export const userPostsPath = (id) => `/feed/user/${id}`;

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
