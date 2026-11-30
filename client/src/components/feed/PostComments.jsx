import { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { Send, Trash2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { listComments, addComment, deleteComment, COMMENT_TEXT_MAX } from "../../services/posts";
import { feedError, timeAgo } from "../../utils/posts";
import UserAvatar from "../UserAvatar";

const mergeComments = (list, more) => {
  const seen = new Set(list.map((c) => c.id));
  return [...list, ...(more || []).filter((c) => c?.id && !seen.has(c.id))];
};

// The comments under a post (oldest first) with a box to add one.
// onCount(commentCount) keeps the post's counter in sync after adding/deleting.
export default function PostComments({ postId, t, n, date, onCount }) {
  const { user } = useAuth();
  const location = useLocation();
  const [attempt, setAttempt] = useState(0);
  const [res, setRes] = useState({ sig: null, comments: [], nextCursor: null, error: null });
  const [moreBusy, setMoreBusy] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const sig = `${postId}|${attempt}`;

  useEffect(() => {
    let cancelled = false;
    listComments(postId)
      .then((d) => !cancelled && setRes({ sig, comments: d.comments || [], nextCursor: d.nextCursor || null, error: null }))
      .catch((err) => !cancelled && setRes({ sig, comments: [], nextCursor: null, error: err }));
    return () => {
      cancelled = true;
    };
  }, [postId, sig]);

  const loading = res.sig !== sig;

  function loadMore() {
    if (moreBusy || !res.nextCursor) return;
    setMoreBusy(true);
    listComments(postId, res.nextCursor)
      .then((d) =>
        setRes((r) => (r.sig === sig ? { ...r, comments: mergeComments(r.comments, d.comments), nextCursor: d.nextCursor || null } : r))
      )
      .catch((err) => toast.error(feedError(err, t)))
      .finally(() => setMoreBusy(false));
  }

  async function submit(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const d = await addComment(postId, body);
      if (d?.comment) setRes((r) => ({ ...r, comments: mergeComments(r.comments, [d.comment]) }));
      if (typeof d?.commentCount === "number") onCount(d.commentCount);
      setText("");
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setSending(false);
    }
  }

  async function remove(c) {
    if (!window.confirm(t("confirmDeleteComment"))) return;
    setDeletingId(c.id);
    try {
      const d = await deleteComment(postId, c.id);
      setRes((r) => ({ ...r, comments: r.comments.filter((x) => x.id !== c.id) }));
      if (typeof d?.commentCount === "number") onCount(d.commentCount);
      toast.success(t("commentDeleted"));
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setDeletingId(null);
    }
  }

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
          {res.comments.length === 0 && <p className="py-1 text-sm text-gray-500">{t("noComments")}</p>}
          <ul className="space-y-3">
            {res.comments.map((c) => (
              <li key={c.id} className="flex items-start gap-2.5">
                <UserAvatar name={c.author?.name} src={c.author?.avatar} size="h-8 w-8 text-xs" />
                <div className="min-w-0 flex-1">
                  <div className="rounded-2xl bg-gray-50 px-3 py-2">
                    <p className="truncate text-sm font-semibold text-gray-900">{c.author?.name}</p>
                    <p className="whitespace-pre-line break-words text-sm text-gray-700">{c.text}</p>
                  </div>
                  <div className="mt-0.5 flex items-center gap-3 px-3 text-xs text-gray-400">
                    <time dateTime={c.createdAt}>{timeAgo(c.createdAt, t, date)}</time>
                    {c.canDelete && (
                      <button
                        type="button"
                        onClick={() => remove(c)}
                        disabled={deletingId === c.id}
                        className="inline-flex items-center gap-1 font-medium text-gray-500 hover:text-red-600 disabled:opacity-50"
                      >
                        <Trash2 size={12} /> {t("deleteComment")}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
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
        <form onSubmit={submit} className="mt-3 flex items-start gap-2">
          <UserAvatar name={user.name} src={user.avatar} size="h-8 w-8 text-xs" tone="red" />
          <div className="min-w-0 flex-1">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(e);
              }}
              maxLength={COMMENT_TEXT_MAX}
              rows={1}
              aria-label={t("commentLabel")}
              placeholder={t("commentPlaceholder")}
              className="block max-h-40 min-h-[2.5rem] w-full resize-y rounded-2xl border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
            />
            {text.length > COMMENT_TEXT_MAX - 100 && (
              <span className="mt-0.5 block text-right text-xs text-gray-400">
                {n(text.length)}/{n(COMMENT_TEXT_MAX)}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label={sending ? t("sending") : t("send")}
            title={t("send")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-red text-white transition hover:bg-brand-red-dark disabled:opacity-50"
          >
            <Send size={16} />
          </button>
        </form>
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
