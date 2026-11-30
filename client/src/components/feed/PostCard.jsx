import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Ellipsis, Pencil, Trash2, Flag, MessageSquare, EyeOff, Repeat2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useChatEvent } from "../../context/MessagesContext";
import useT from "../../i18n/useT";
import dict from "../../i18n/feed";
import { deletePost, updatePost, reactToPost, removeReaction, POST_TEXT_MAX } from "../../services/posts";
import {
  applyReaction,
  countsOf,
  feedError,
  KIND_CHIP,
  postImageSrc,
  reactorsSummary,
  REACTION_EMOJI,
  timeAgo,
  topReactions,
  userPostsPath,
} from "../../utils/posts";
import UserAvatar from "../UserAvatar";
import { ImageViewer } from "./FeedModal";
import KindChips from "./KindChips";
import { ReactionsDialog, SharesDialog } from "./PeopleDialogs";
import PostComments from "./PostComments";
import ReactionButton from "./ReactionButton";
import ReportDialog from "./ReportDialog";
import ShareMenu from "./ShareMenu";
import usePopover from "./usePopover";
import usePostWatch from "./usePostWatch";
import useRequireLogin from "./useRequireLogin";

const ROLE_BADGE = {
  doctor: "bg-teal-50 text-teal-700",
  bank_staff: "bg-blue-50 text-brand-blue",
  admin: "bg-gray-100 text-gray-700",
};

const actionClass =
  "flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium text-gray-600 transition hover:bg-gray-50 hover:text-gray-900";

const menuItem =
  "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-gray-700 transition hover:bg-gray-50 disabled:cursor-default disabled:opacity-50 disabled:hover:bg-white";

// Long text is cut to ~6 lines with "See more"
const isLong = (text) => text.length > 420 || text.split("\n").length > 6;

function PostText({ text, t, className = "" }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const long = isLong(text);
  return (
    <div className={className}>
      <p className={`whitespace-pre-line break-words text-[15px] leading-relaxed text-gray-800 ${long && !expanded ? "line-clamp-6" : ""}`}>
        {text}
      </p>
      {long && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="mt-1 text-sm font-semibold text-brand-blue hover:underline"
        >
          {expanded ? t("seeLess") : t("seeMore")}
        </button>
      )}
    </div>
  );
}

function PostPhoto({ image, name, t, className = "" }) {
  const [viewing, setViewing] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = postImageSrc(image);
  const close = useCallback(() => setViewing(false), []);
  if (!src || failed) return null;
  const alt = t("photoAlt", { name: name || "" });
  return (
    <>
      <button
        type="button"
        onClick={() => setViewing(true)}
        aria-label={t("viewPhoto")}
        className={`block w-full overflow-hidden bg-gray-100 ${className}`}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className="mx-auto max-h-[32rem] w-full object-cover"
        />
      </button>
      {viewing && <ImageViewer src={src} alt={alt} closeLabel={t("common:close")} onClose={close} />}
    </>
  );
}

function AuthorBadges({ author, t }) {
  if (!author) return null;
  return (
    <>
      {author.isDonor && (
        <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-brand-red">{t("donor")}</span>
      )}
      {ROLE_BADGE[author.role] && (
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[author.role]}`}>
          {t(`role_${author.role}`)}
        </span>
      )}
    </>
  );
}

// A person's name (or avatar) linking to their posts
function AuthorLink({ author, className = "", children, ...rest }) {
  if (!author?.id) return <span className={className}>{children}</span>;
  return (
    <Link to={userPostsPath(author.id)} className={className} {...rest}>
      {children}
    </Link>
  );
}

function MetaLine({ post, t, date }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-gray-500">
      {post.kind && KIND_CHIP[post.kind] && (
        <span className={`rounded-full px-2 py-0.5 font-semibold ${KIND_CHIP[post.kind]}`}>{t(`kind_${post.kind}`)}</span>
      )}
      <Link to={`/feed/${post.id}`} className="hover:underline" title={post.createdAt ? new Date(post.createdAt).toLocaleString() : ""}>
        <time dateTime={post.createdAt}>{timeAgo(post.createdAt, t, date)}</time>
      </Link>
      {post.editedAt && <span>· {t("edited")}</span>}
    </p>
  );
}

// The original post inside a share
function SharedPost({ shared, t, date }) {
  if (shared.unavailable) {
    return (
      <div className="mx-4 mt-3 rounded-xl border border-dashed border-gray-200 bg-gray-50 px-4 py-5 text-center text-sm text-gray-500">
        {t("unavailable")}
      </div>
    );
  }
  return (
    <div className="mx-4 mt-3 overflow-hidden rounded-xl border border-gray-200">
      <div className="flex items-start gap-2.5 px-3 pt-3">
        <AuthorLink author={shared.author} className="shrink-0" tabIndex={-1} aria-hidden="true">
          <UserAvatar name={shared.author?.name} src={shared.author?.avatar} size="h-8 w-8 text-xs" />
        </AuthorLink>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <AuthorLink author={shared.author} className="truncate text-sm font-semibold text-gray-900 hover:underline">
              {shared.author?.name}
            </AuthorLink>
            <AuthorBadges author={shared.author} t={t} />
          </div>
          <MetaLine post={shared} t={t} date={date} />
        </div>
      </div>
      <PostText text={shared.text} t={t} className="px-3 pt-2" />
      <PostPhoto image={shared.image} name={shared.author?.name} t={t} className="mt-3" />
      {!shared.image && <div className="h-3" />}
    </div>
  );
}

/**
 * One post in the feed.
 *  onUpdate(patch | (post) => post)  change this post in the parent's list
 *  onRemove(id)                      the post was deleted
 *  onShared(newPost)                 the viewer re-shared it to the feed
 */
export default function PostCard({ post, onUpdate, onRemove, onShared, initialCommentsOpen = false, focusCommentId = null }) {
  const { t, n, date } = useT(dict);
  const { user } = useAuth();
  const requireLogin = useRequireLogin();
  const [commentsOpen, setCommentsOpen] = useState(initialCommentsOpen);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState(null); // { text, kind }
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(null); // "reactions" | "shares"
  const menuRef = useRef(null);
  const reactSeq = useRef(0);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const closePeople = useCallback(() => setPeople(null), []);
  usePopover(menuOpen, menuRef, closeMenu);

  // Live counts while this card is on screen (logged-in viewers)
  usePostWatch(post.id);
  useChatEvent("post:activity", (d) => {
    if (!d || d.postId !== post.id) return;
    const patch = {};
    if (d.reactionCounts) patch.reactionCounts = d.reactionCounts;
    for (const k of ["reactionTotal", "commentCount", "shareCount"]) if (typeof d[k] === "number") patch[k] = d[k];
    if (Object.keys(patch).length) onUpdate(patch);
  });

  const author = post.author || {};
  const isOwn = Boolean(post.canEdit) || (user && author.id && author.id === user.id);
  const counts = countsOf(post);
  const total = post.reactionTotal ?? counts.love + counts.support + counts.inspired;
  const top = topReactions(post);
  const commentCount = post.commentCount || 0;
  const shareCount = post.shareCount || 0;
  const summary = reactorsSummary(post, user?.id, t);
  const me = user ? { id: user.id, name: user.name } : null;

  // Optimistic: show the new reaction at once, then use the server's counts
  function react(type) {
    if (!requireLogin()) return;
    const before = {
      myReaction: post.myReaction || null,
      reactionCounts: post.reactionCounts,
      reactionTotal: post.reactionTotal,
      topReactors: post.topReactors,
    };
    const next = applyReaction(post, type, me);
    onUpdate((p) => applyReaction(p, type, me));
    const seq = ++reactSeq.current;
    (next.myReaction ? reactToPost(post.id, next.myReaction) : removeReaction(post.id))
      .then((d) => {
        if (seq !== reactSeq.current || !d) return;
        onUpdate({
          myReaction: d.myReaction ?? null,
          ...(d.reactionCounts ? { reactionCounts: d.reactionCounts } : {}),
          ...(typeof d.reactionTotal === "number" ? { reactionTotal: d.reactionTotal } : {}),
        });
      })
      .catch((err) => {
        if (seq !== reactSeq.current) return;
        onUpdate(before);
        toast.error(feedError(err, t));
      });
  }

  async function remove() {
    setMenuOpen(false);
    if (!window.confirm(t("confirmDelete"))) return;
    setBusy(true);
    try {
      await deletePost(post.id);
      toast.success(t("deleted"));
      onRemove(post.id);
    } catch (err) {
      toast.error(feedError(err, t));
      setBusy(false);
    }
  }

  async function saveEdit(e) {
    e.preventDefault();
    const text = editing.text.trim();
    if (!text && !post.image && !post.sharedPost) {
      toast.error(t("textOrPhoto"));
      return;
    }
    setBusy(true);
    try {
      const d = await updatePost(post.id, { text, kind: editing.kind });
      onUpdate(d?.post ? d.post : { text, kind: editing.kind, editedAt: new Date().toISOString() });
      setEditing(null);
      toast.success(t("editSaved"));
    } catch (err) {
      toast.error(feedError(err, t));
    } finally {
      setBusy(false);
    }
  }

  const openReport = () => {
    setMenuOpen(false);
    if (!requireLogin()) return;
    setReporting(true);
  };
  const closeReport = useCallback(() => setReporting(false), []);

  const menuItems = [];
  if (post.canEdit) {
    menuItems.push(
      <button
        key="edit"
        type="button"
        role="menuitem"
        className={menuItem}
        onClick={() => {
          setMenuOpen(false);
          setEditing({ text: post.text || "", kind: post.kind || "experience" });
        }}
      >
        <Pencil size={16} className="text-gray-400" /> {t("edit")}
      </button>
    );
  }
  if (post.canDelete) {
    menuItems.push(
      <button key="delete" type="button" role="menuitem" className={`${menuItem} text-red-600`} onClick={remove}>
        <Trash2 size={16} /> {t("delete")}
      </button>
    );
  }
  if (!isOwn) {
    menuItems.push(
      <button key="report" type="button" role="menuitem" className={menuItem} disabled={post.reportedByMe} onClick={openReport}>
        <Flag size={16} className="text-gray-400" /> {post.reportedByMe ? t("reported") : t("report")}
      </button>
    );
  }

  return (
    <article className={`card ${busy ? "opacity-70" : ""}`} aria-busy={busy}>
      {post.hidden && (
        <div className="flex items-center gap-2 rounded-t-2xl border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800">
          <EyeOff size={14} className="shrink-0" /> {t("hiddenNotice")}
        </div>
      )}

      <header className="flex items-start gap-3 px-4 pt-4">
        <AuthorLink author={author} className="shrink-0" tabIndex={-1} aria-hidden="true">
          <UserAvatar name={author.name} src={author.avatar} size="h-11 w-11 text-sm" />
        </AuthorLink>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <AuthorLink author={author} className="truncate font-semibold text-gray-900 hover:underline">
              {author.name}
            </AuthorLink>
            <AuthorBadges author={author} t={t} />
            {post.sharedPost && (
              <span className="inline-flex items-center gap-1 text-sm text-gray-500">
                <Repeat2 size={14} aria-hidden="true" /> {t("sharedAPost")}
              </span>
            )}
          </div>
          <MetaLine post={post} t={t} date={date} />
        </div>
        {menuItems.length > 0 && (
          <div ref={menuRef} className="relative -mr-2 -mt-1">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={t("moreOptions")}
              className="rounded-full p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800"
            >
              <Ellipsis size={20} />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-20 mt-1 w-52 overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-lg ring-1 ring-black/5"
              >
                {menuItems}
              </div>
            )}
          </div>
        )}
      </header>

      {editing ? (
        <form onSubmit={saveEdit} className="px-4 pt-3">
          <KindChips value={editing.kind} onChange={(kind) => setEditing((s) => ({ ...s, kind }))} t={t} label={t("kindLabel")} />
          <textarea
            value={editing.text}
            onChange={(e) => setEditing((s) => ({ ...s, text: e.target.value }))}
            maxLength={POST_TEXT_MAX}
            rows={5}
            autoFocus
            aria-label={t("edit")}
            className="mt-2 w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-[15px] outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-gray-400">
              {n(editing.text.length)}/{n(POST_TEXT_MAX)}
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} disabled={busy} className="btn-secondary px-4 py-2">
                {t("common:cancel")}
              </button>
              <button type="submit" disabled={busy} className="btn-primary px-4 py-2">
                {busy ? t("common:saving") : t("saveEdit")}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <PostText text={post.text} t={t} className="px-4 pt-3" />
      )}

      {post.image && <PostPhoto image={post.image} name={author.name} t={t} className="mt-3" />}
      {post.sharedPost && <SharedPost shared={post.sharedPost} t={t} date={date} />}

      {(total > 0 || commentCount > 0 || shareCount > 0) && (
        <div className="mt-3 flex items-center justify-between gap-3 px-4 text-sm text-gray-500">
          {total > 0 ? (
            <button
              type="button"
              onClick={() => setPeople("reactions")}
              aria-haspopup="dialog"
              aria-label={`${summary ? `${summary}. ` : ""}${t("reactions", { count: total })}. ${t("seeWhoReacted")}`}
              className="flex min-w-0 items-center gap-1.5 hover:underline"
            >
              <span className="flex shrink-0 -space-x-1" aria-hidden="true">
                {top.map((r) => (
                  <span key={r} className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-xs ring-2 ring-white">
                    {REACTION_EMOJI[r]}
                  </span>
                ))}
              </span>
              <span className="truncate" aria-hidden="true">
                {summary || n(total)}
              </span>
            </button>
          ) : (
            <span />
          )}
          <span className="flex shrink-0 items-center gap-3">
            {commentCount > 0 && (
              <button type="button" onClick={() => setCommentsOpen(true)} className="hover:underline">
                {t("comments", { count: commentCount })}
              </button>
            )}
            {shareCount > 0 && (
              <button type="button" onClick={() => setPeople("shares")} aria-haspopup="dialog" className="hover:underline">
                {t("shares", { count: shareCount })}
              </button>
            )}
          </span>
        </div>
      )}

      <div className="mx-4 mt-2 flex items-stretch gap-1 border-t border-gray-100 py-1">
        <ReactionButton myReaction={post.myReaction || null} onReact={react} canReact={requireLogin} t={t} actionClass={actionClass} />
        <button
          type="button"
          onClick={() => setCommentsOpen((o) => !o)}
          aria-expanded={commentsOpen}
          className={`${actionClass} min-w-0 flex-1`}
        >
          <MessageSquare size={18} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{t("comment")}</span>
        </button>
        <ShareMenu
          post={post}
          t={t}
          actionClass={actionClass}
          canShare={requireLogin}
          onShared={onShared}
          onShareCount={(shareCount) => onUpdate({ shareCount })}
        />
      </div>

      {commentsOpen && (
        <PostComments
          postId={post.id}
          postAuthorId={author.id}
          focusCommentId={focusCommentId}
          t={t}
          n={n}
          date={date}
          onCount={(commentCount) => onUpdate({ commentCount })}
        />
      )}

      {people === "reactions" && <ReactionsDialog post={post} t={t} n={n} onClose={closePeople} />}
      {people === "shares" && <SharesDialog post={post} t={t} date={date} onClose={closePeople} />}

      {reporting && (
        <ReportDialog
          postId={post.id}
          t={t}
          n={n}
          onClose={closeReport}
          onDone={() => {
            setReporting(false);
            onUpdate({ reportedByMe: true });
          }}
        />
      )}
    </article>
  );
}
