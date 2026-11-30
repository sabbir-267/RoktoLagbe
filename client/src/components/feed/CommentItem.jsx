import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Ellipsis, Heart, Pencil, Trash2 } from "lucide-react";
import { splitMentions, timeAgo, userPostsPath } from "../../utils/posts";
import UserAvatar from "../UserAvatar";
import usePopover from "./usePopover";

const menuItem =
  "flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-gray-700 transition hover:bg-gray-50 disabled:opacity-50";

// Comment text with @mentions as links to the person's posts. Built from plain strings and
// <Link> elements only, so nothing in the text is ever treated as HTML.
export function CommentText({ text, mentions }) {
  const parts = splitMentions(text, mentions);
  return (
    <p className="whitespace-pre-line break-words text-sm text-gray-700">
      {parts.map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <Link key={i} to={userPostsPath(part.mention.id)} className="font-semibold text-brand-blue hover:underline">
            {part.text}
          </Link>
        )
      )}
    </p>
  );
}

/**
 * One comment or reply.
 *  editor   the edit box to show instead of the text (when editing)
 */
export default function CommentItem({ comment: c, t, n, date, highlighted, busy, editor, onLike, onReply, onEdit, onDelete }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  usePopover(menuOpen, menuRef, closeMenu);
  const author = c.author || {};
  const likes = c.likeCount || 0;
  const hasMenu = !editor && (c.canEdit || c.canDelete);
  const authorPath = author.id ? userPostsPath(author.id) : null;

  return (
    <div id={`comment-${c.id}`} className={`flex scroll-mt-24 items-start gap-2.5 ${busy ? "opacity-60" : ""}`}>
      {authorPath ? (
        <Link to={authorPath} aria-hidden="true" tabIndex={-1} className="shrink-0">
          <UserAvatar name={author.name} src={author.avatar} size={c.parentId ? "h-7 w-7 text-[10px]" : "h-8 w-8 text-xs"} />
        </Link>
      ) : (
        <UserAvatar name={author.name} src={author.avatar} size={c.parentId ? "h-7 w-7 text-[10px]" : "h-8 w-8 text-xs"} />
      )}
      <div className="min-w-0 flex-1">
        {editor || (
          <div className="flex items-start gap-1">
            <div
              className={`relative min-w-0 rounded-2xl px-3 py-2 transition-colors duration-700 ${
                highlighted ? "bg-amber-100 ring-2 ring-amber-300" : "bg-gray-50"
              }`}
            >
              {authorPath ? (
                <Link to={authorPath} className="block truncate text-sm font-semibold text-gray-900 hover:underline">
                  {author.name}
                </Link>
              ) : (
                <p className="truncate text-sm font-semibold text-gray-900">{author.name}</p>
              )}
              <CommentText text={c.text} mentions={c.mentions} />
              {likes > 0 && (
                <span
                  className="absolute -bottom-2.5 right-1 inline-flex items-center gap-0.5 rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-600 shadow ring-1 ring-black/5"
                  aria-label={t("likes", { count: likes })}
                >
                  <Heart size={10} className="fill-brand-red text-brand-red" aria-hidden="true" />
                  <span aria-hidden="true">{n(likes)}</span>
                </span>
              )}
            </div>
            {hasMenu && (
              <div ref={menuRef} className="relative shrink-0 self-center">
                <button
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label={t("commentOptions")}
                  className="rounded-full p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
                >
                  <Ellipsis size={16} />
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-lg ring-1 ring-black/5"
                  >
                    {c.canEdit && (
                      <button
                        type="button"
                        role="menuitem"
                        className={menuItem}
                        onClick={() => {
                          setMenuOpen(false);
                          onEdit(c);
                        }}
                      >
                        <Pencil size={14} className="text-gray-400" /> {t("editComment")}
                      </button>
                    )}
                    {c.canDelete && (
                      <button
                        type="button"
                        role="menuitem"
                        className={`${menuItem} text-red-600`}
                        disabled={busy}
                        onClick={() => {
                          setMenuOpen(false);
                          onDelete(c);
                        }}
                      >
                        <Trash2 size={14} /> {t("deleteComment")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {!editor && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 text-xs text-gray-500">
            <time dateTime={c.createdAt} title={c.createdAt ? new Date(c.createdAt).toLocaleString() : ""}>
              {timeAgo(c.createdAt, t, date)}
            </time>
            <button
              type="button"
              onClick={() => onLike(c)}
              aria-pressed={Boolean(c.likedByMe)}
              className={`font-semibold hover:underline ${c.likedByMe ? "text-brand-red" : "text-gray-600"}`}
            >
              {c.likedByMe ? t("liked") : t("like")}
            </button>
            <button type="button" onClick={() => onReply(c)} className="font-semibold text-gray-600 hover:underline">
              {t("reply")}
            </button>
            {c.editedAt && <span>{t("edited")}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
