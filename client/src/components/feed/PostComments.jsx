import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuth } from "../../context/AuthContext";
import { useChatEvent } from "../../context/MessagesContext";
import {
  listComments,
  listReplies,
  getComment,
  addComment,
  editComment,
  deleteComment,
  likeComment,
  unlikeComment,
} from "../../services/posts";
import { feedError, mergePosts as mergeById, upsertById } from "../../utils/posts";
import CommentBox from "./CommentBox";
import CommentItem from "./CommentItem";
import useRequireLogin from "./useRequireLogin";

const HIGHLIGHT_MS = 3000;

// Replies state of one top-level comment. `counted` remembers replies already added to the
// parent's replyCount, so our own reply and the live event for it don't count twice.
const emptyReplies = { open: false, loaded: false, loading: false, error: false, items: [], nextCursor: null, counted: [] };

const patchList = (list, id, patch) =>
  list.map((c) => (c.id === id ? (typeof patch === "function" ? patch(c) : { ...c, ...patch }) : c));

// Changes one comment wherever it is (top level or among replies)
function patchEverywhere(r, id, patch) {
  const replies = {};
  for (const [pid, rs] of Object.entries(r.replies)) replies[pid] = { ...rs, items: patchList(rs.items, id, patch) };
  return { ...r, comments: patchList(r.comments, id, patch), replies };
}

const bumpReplyCount = (comments, parentId, by) =>
  patchList(comments, parentId, (p) => ({ ...p, replyCount: Math.max(0, (p.replyCount || 0) + by) }));

/**
 * The comments under a post (top level oldest first, replies under each), with a box to add one.
 *  postAuthorId     lets the viewer delete any comment on their own post (live comments)
 *  focusCommentId   deep link (?comment=): load that comment, open its thread, scroll to it, highlight it
 *  onCount(n)       keeps the post's counter in sync after adding/deleting
 */
export default function PostComments({ postId, postAuthorId, focusCommentId, t, n, date, onCount }) {
  const { user } = useAuth();
  const location = useLocation();
  const requireLogin = useRequireLogin();
  const [attempt, setAttempt] = useState(0);
  const [res, setRes] = useState({ sig: null, comments: [], nextCursor: null, error: null, replies: {}, gone: false });
  const [moreBusy, setMoreBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [replyBox, setReplyBox] = useState(null); // { parentId, key, text, mentions }
  const [flash, setFlash] = useState(null); // id of the comment to highlight
  const likeSeq = useRef({});
  const replyKey = useRef(0);
  const sig = `${postId}|${focusCommentId || ""}|${user?.id ?? "guest"}|${attempt}`;

  const isAdmin = user?.role === "admin";
  // Live comments come without the viewer's rights; work them out here
  const withRights = (c) => {
    if (!user || !c) return c;
    const own = c.author?.id === user.id;
    const canDelete = own || isAdmin || (postAuthorId && postAuthorId === user.id);
    return { ...c, canEdit: Boolean(c.canEdit || own), canDelete: Boolean(c.canDelete || canDelete) };
  };

  // First page, plus the deep-linked comment (and its thread) when there is one
  useEffect(() => {
    let cancelled = false;
    const focus = focusCommentId ? getComment(postId, focusCommentId).catch(() => null) : Promise.resolve(null);
    Promise.all([listComments(postId), focus])
      .then(async ([d, f]) => {
        let comments = d?.comments || [];
        const replies = {};
        let target = null;
        const comment = f?.comment;
        const top = comment ? f.parent || (comment.parentId ? null : comment) : null;
        if (top) {
          if (!comments.some((c) => c.id === top.id)) comments = [top, ...comments];
          target = comment.id;
          if (f.parent) {
            const r = await listReplies(postId, f.parent.id).catch(() => null);
            replies[f.parent.id] = {
              ...emptyReplies,
              open: true,
              loaded: Boolean(r),
              items: upsertById(r?.replies || [], [comment]),
              nextCursor: r?.nextCursor || null,
            };
          }
        }
        if (cancelled) return;
        setRes({ sig, comments, nextCursor: d?.nextCursor || null, error: null, replies, gone: Boolean(focusCommentId && !target) });
        if (target) setFlash(target);
      })
      .catch((err) => !cancelled && setRes({ sig, comments: [], nextCursor: null, error: err, replies: {}, gone: false }));
    return () => {
      cancelled = true;
    };
  }, [postId, focusCommentId, sig]);

  // Scroll to the highlighted comment, then let the highlight fade
  useEffect(() => {
    if (!flash) return undefined;
    const el = document.getElementById(`comment-${flash}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = setTimeout(() => setFlash(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const loading = res.sig !== sig;

  function loadMore() {
    if (moreBusy || !res.nextCursor) return;
    setMoreBusy(true);
    listComments(postId, res.nextCursor)
      .then((d) =>
        setRes((r) => (r.sig === sig ? { ...r, comments: mergeById(r.comments, d.comments), nextCursor: d.nextCursor || null } : r))
      )
      .catch((err) => toast.error(feedError(err, t)))
      .finally(() => setMoreBusy(false));
  }

  const setReplies = (parentId, fn) =>
    setRes((r) => (r.sig === sig ? { ...r, replies: { ...r.replies, [parentId]: fn(r.replies[parentId] || emptyReplies) } } : r));

  function loadReplies(parentId, cursor = null) {
    setReplies(parentId, (rs) => ({ ...rs, open: true, loading: true, error: false }));
    listReplies(postId, parentId, cursor)
      .then((d) =>
        setReplies(parentId, (rs) => ({
          ...rs,
          loading: false,
          loaded: true,
          // the first page goes before replies added meanwhile; later pages after
          items: cursor ? mergeById(rs.items, d.replies) : mergeById(d.replies || [], rs.items),
          nextCursor: d.nextCursor || null,
        }))
      )
      .catch(() => setReplies(parentId, (rs) => ({ ...rs, loading: false, error: true })));
  }

  function toggleReplies(c) {
    const rs = res.replies[c.id];
    if (rs?.open) setReplies(c.id, (x) => ({ ...x, open: false }));
    else if (rs?.loaded) setReplies(c.id, (x) => ({ ...x, open: true }));
    else loadReplies(c.id);
  }

  // Adds a top-level comment. Live ones only when the list is complete (otherwise it would
  // jump ahead of older comments not loaded yet); our own always, replacing a live copy.
  function addTop(comment, own) {
    setRes((r) => {
      if (r.sig !== sig) return r;
      const exists = r.comments.some((c) => c.id === comment.id);
      if (exists) return own ? { ...r, comments: upsertById(r.comments, [comment]) } : r;
      if (!own && r.nextCursor) return r;
      return { ...r, comments: [...r.comments, comment] };
    });
  }

  function addReply(parentId, comment, own) {
    setRes((r) => {
      if (r.sig !== sig) return r;
      const rs = r.replies[parentId] || emptyReplies;
      const present = rs.items.some((c) => c.id === comment.id);
      const counted = present || rs.counted.includes(comment.id);
      let items = rs.items;
      if (present) items = own ? upsertById(items, [comment]) : items;
      else if (own || (rs.loaded && !rs.nextCursor)) items = [...items, comment];
      return {
        ...r,
        comments: counted ? r.comments : bumpReplyCount(r.comments, parentId, 1),
        replies: { ...r.replies, [parentId]: { ...rs, items, counted: counted ? rs.counted : [...rs.counted, comment.id] } },
      };
    });
  }

  function removeComment(commentId, parentId) {
    setRes((r) => {
      if (r.sig !== sig) return r;
      if (!parentId) {
        const replies = { ...r.replies };
        delete replies[commentId];
        return { ...r, comments: r.comments.filter((c) => c.id !== commentId), replies };
      }
      const rs = r.replies[parentId] || emptyReplies;
      const present = rs.items.some((c) => c.id === commentId);
      // a loaded list without it: already removed (e.g. we deleted it ourselves)
      if (!present && rs.loaded) return r;
      return {
        ...r,
        comments: bumpReplyCount(r.comments, parentId, -1),
        replies: { ...r.replies, [parentId]: { ...rs, items: rs.items.filter((c) => c.id !== commentId) } },
      };
    });
  }

  // Live updates for this post (the card already watches it)
  useChatEvent("comment:new", (d) => {
    if (d?.postId !== postId || !d.comment?.id) return;
    const c = withRights(d.comment);
    if (c.parentId) addReply(c.parentId, c, false);
    else addTop(c, false);
  });
  useChatEvent("comment:deleted", (d) => {
    if (d?.postId !== postId || !d.commentId) return;
    removeComment(d.commentId, d.parentId || null);
  });
  useChatEvent("comment:liked", (d) => {
    if (d?.postId !== postId || !d.commentId || typeof d.likeCount !== "number") return;
    setRes((r) => (r.sig === sig ? patchEverywhere(r, d.commentId, { likeCount: d.likeCount }) : r));
  });

  async function submitTop(text, mentions) {
    try {
      const d = await addComment(postId, { text, mentions: mentions.map((m) => m.id) });
      if (d?.comment) addTop(withRights(d.comment), true);
      if (typeof d?.commentCount === "number") onCount(d.commentCount);
      return true;
    } catch (err) {
      toast.error(feedError(err, t));
      return false;
    }
  }

  async function submitReply(text, mentions) {
    const parentId = replyBox?.parentId;
    if (!parentId) return false;
    try {
      const d = await addComment(postId, { text, parentId, mentions: mentions.map((m) => m.id) });
      if (d?.comment) {
        const c = withRights(d.comment);
        addReply(c.parentId || parentId, c, true);
      }
      if (typeof d?.commentCount === "number") onCount(d.commentCount);
      setReplyBox(null);
      return true;
    } catch (err) {
      toast.error(feedError(err, t));
      return false;
    }
  }

  function startReply(c) {
    if (!requireLogin()) return;
    const parentId = c.parentId || c.id;
    const other = c.author?.id && c.author.id !== user.id && c.author.name;
    replyKey.current += 1;
    setReplyBox({
      parentId,
      key: replyKey.current,
      text: other ? `@${c.author.name} ` : "",
      mentions: other ? [{ id: c.author.id, name: c.author.name }] : [],
    });
    const rs = res.replies[parentId];
    const parent = res.comments.find((x) => x.id === parentId);
    if (!rs?.open) {
      if (rs?.loaded || !(parent?.replyCount > 0)) setReplies(parentId, (x) => ({ ...x, open: true }));
      else loadReplies(parentId);
    }
  }

  // Optimistic like; the server's count wins
  function toggleLike(c) {
    if (!requireLogin()) return;
    const liked = !c.likedByMe;
    const before = { likedByMe: Boolean(c.likedByMe), likeCount: c.likeCount || 0 };
    setRes((r) => patchEverywhere(r, c.id, { likedByMe: liked, likeCount: Math.max(0, before.likeCount + (liked ? 1 : -1)) }));
    const seq = (likeSeq.current[c.id] || 0) + 1;
    likeSeq.current[c.id] = seq;
    (liked ? likeComment(postId, c.id) : unlikeComment(postId, c.id))
      .then((d) => {
        if (likeSeq.current[c.id] !== seq || !d) return;
        const patch = { likedByMe: typeof d.liked === "boolean" ? d.liked : liked };
        if (typeof d.likeCount === "number") patch.likeCount = d.likeCount;
        setRes((r) => patchEverywhere(r, c.id, patch));
      })
      .catch((err) => {
        if (likeSeq.current[c.id] !== seq) return;
        setRes((r) => patchEverywhere(r, c.id, before));
        toast.error(feedError(err, t));
      });
  }

  async function saveEdit(c, text, mentions) {
    try {
      const d = await editComment(postId, c.id, { text, mentions: mentions.map((m) => m.id) });
      const updated = d?.comment
        ? { ...d.comment, canEdit: c.canEdit, canDelete: c.canDelete, likedByMe: d.comment.likedByMe ?? c.likedByMe }
        : { text, mentions, editedAt: new Date().toISOString() };
      setRes((r) => patchEverywhere(r, c.id, updated));
      setEditingId(null);
      toast.success(t("commentEdited"));
      return true;
    } catch (err) {
      toast.error(feedError(err, t));
      return false;
    }
  }

  async function remove(c) {
    if (!window.confirm(c.parentId ? t("confirmDeleteReply") : t("confirmDeleteComment"))) return;
    setBusyId(c.id);
    try {
      const d = await deleteComment(postId, c.id);
      removeComment(c.id, c.parentId || null);
      if (replyBox?.parentId === c.id) setReplyBox(null);
      if (typeof d?.commentCount === "number") onCount(d.commentCount);
      toast.success(t("commentDeleted"));
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setBusyId(null);
    }
  }

  const renderItem = (c) => (
    <CommentItem
      comment={c}
      t={t}
      n={n}
      date={date}
      highlighted={flash === c.id}
      busy={busyId === c.id}
      onLike={toggleLike}
      onReply={startReply}
      onEdit={(x) => setEditingId(x.id)}
      onDelete={remove}
      editor={
        editingId === c.id ? (
          <CommentBox
            postId={postId}
            t={t}
            n={n}
            initialText={c.text || ""}
            initialMentions={c.mentions || []}
            label={t("editComment")}
            submitLabel={t("saveEdit")}
            showAvatar={false}
            autoFocus
            onSubmit={(text, mentions) => saveEdit(c, text, mentions)}
            onCancel={() => setEditingId(null)}
          />
        ) : null
      }
    />
  );

  return (
    <div className="border-t border-gray-100 px-4 pb-4 pt-3">
      {loading ? (
        <div className="flex justify-center py-4">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-red-100 border-t-brand-red" />
        </div>
      ) : res.error ? (
        <p className="py-2 text-sm text-red-600">
          {t("commentsFailed")}{" "}
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className="font-semibold underline">
            {t("common:tryAgain")}
          </button>
        </p>
      ) : (
        <>
          {res.gone && <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-500">{t("commentGone")}</p>}
          {res.comments.length === 0 && <p className="py-1 text-sm text-gray-500">{t("noComments")}</p>}
          <ul className="space-y-4">
            {res.comments.map((c) => {
              const rs = res.replies[c.id] || emptyReplies;
              const count = c.replyCount || 0;
              const showBox = replyBox?.parentId === c.id && user;
              return (
                <li key={c.id}>
                  {renderItem(c)}
                  {(count > 0 || rs.items.length > 0 || showBox) && (
                    <div className="ml-10 mt-2 space-y-3 sm:ml-11">
                      {rs.open && rs.items.length > 0 && (
                        <ul className="space-y-3">
                          {rs.items.map((r) => (
                            <li key={r.id}>{renderItem(r)}</li>
                          ))}
                        </ul>
                      )}
                      {rs.loading ? (
                        <p className="text-xs font-semibold text-gray-500">{t("common:loading")}</p>
                      ) : rs.error ? (
                        <button type="button" onClick={() => loadReplies(c.id, rs.loaded ? rs.nextCursor : null)} className="text-xs font-semibold text-red-600 underline">
                          {t("repliesFailed")}
                        </button>
                      ) : rs.open ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {rs.nextCursor && (
                            <button
                              type="button"
                              onClick={() => loadReplies(c.id, rs.nextCursor)}
                              className="text-xs font-semibold text-brand-blue hover:underline"
                            >
                              {t("moreReplies")}
                            </button>
                          )}
                          {rs.items.length > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleReplies(c)}
                              aria-expanded="true"
                              className="text-xs font-semibold text-gray-500 hover:underline"
                            >
                              {t("hideReplies")}
                            </button>
                          )}
                        </div>
                      ) : (
                        count > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleReplies(c)}
                            aria-expanded="false"
                            className="text-xs font-semibold text-brand-blue hover:underline"
                          >
                            {t("viewReplies", { count })}
                          </button>
                        )
                      )}
                      {showBox && (
                        <CommentBox
                          key={replyBox.key}
                          postId={postId}
                          t={t}
                          n={n}
                          initialText={replyBox.text}
                          initialMentions={replyBox.mentions}
                          label={t("replyLabel", { name: c.author?.name || "" })}
                          placeholder={t("replyPlaceholder")}
                          submitLabel={t("sendReply")}
                          autoFocus
                          onSubmit={submitReply}
                          onCancel={() => setReplyBox(null)}
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {res.nextCursor && (
            <button
              type="button"
              onClick={loadMore}
              disabled={moreBusy}
              className="mt-3 text-sm font-semibold text-brand-blue hover:underline disabled:opacity-60"
            >
              {moreBusy ? t("common:loading") : t("moreComments")}
            </button>
          )}
        </>
      )}

      {user ? (
        <div className="mt-4">
          <CommentBox
            postId={postId}
            t={t}
            n={n}
            label={t("commentLabel")}
            placeholder={t("commentPlaceholder")}
            onSubmit={submitTop}
          />
        </div>
      ) : (
        <Link
          to="/login"
          state={{ from: location }}
          className="mt-3 inline-block text-sm font-semibold text-brand-blue hover:underline"
        >
          {t("loginToComment")}
        </Link>
      )}
    </div>
  );
}
