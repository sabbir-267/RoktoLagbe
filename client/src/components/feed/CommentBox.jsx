import { useEffect, useId, useRef, useState } from "react";
import { Send } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { getMentionable, COMMENT_TEXT_MAX } from "../../services/posts";
import { keptMentions } from "../../utils/posts";
import UserAvatar from "../UserAvatar";

const MENTION_DEBOUNCE_MS = 250;

// The "@query" being typed just before the caret: { start, q } or null.
// Names can have spaces, so up to 3 words are allowed after the "@".
function findTrigger(text, caret) {
  const before = text.slice(0, caret);
  const m = before.match(/(^|\s)@([^@\n]{0,30})$/);
  if (!m) return null;
  const q = m[2];
  if (/^\s/.test(q) || /\s\s/.test(q) || q.trim().split(/\s+/).length > 3) return null;
  return { start: caret - q.length - 1, q };
}

// The server answers with a list of { id, name, avatar }
const usersOf = (d) => {
  const list = Array.isArray(d) ? d : d?.users || d?.people || d?.mentionable || d?.results || [];
  return list.filter((u) => u?.id && u?.name).slice(0, 8);
};

/**
 * A comment / reply / edit box with @mention suggestions.
 *  onSubmit(text, mentions[{ id, name }]) → Promise; resolve false to keep the text.
 * Mentions whose "@Name" text was removed are dropped before onSubmit.
 */
export default function CommentBox({
  postId,
  t,
  n,
  initialText = "",
  initialMentions = [],
  label,
  placeholder,
  autoFocus = false,
  showAvatar = true,
  submitLabel,
  onSubmit,
  onCancel,
}) {
  const { user } = useAuth();
  const [text, setText] = useState(initialText);
  const [mentions, setMentions] = useState(initialMentions);
  const [caret, setCaret] = useState(initialText.length);
  const [sending, setSending] = useState(false);
  const [dismissedAt, setDismissedAt] = useState(null); // the "@" closed with Escape or already used
  const [found, setFound] = useState({ q: null, users: [] });
  const [active, setActive] = useState({ key: null, index: 0 });
  const [focused, setFocused] = useState(false);
  const ref = useRef(null);
  const listId = useId();

  const trigger = findTrigger(text, caret);
  const query = trigger && trigger.start !== dismissedAt ? trigger.q : null;
  const key = query === null ? null : `${trigger.start}|${query}`;
  const suggestions = query !== null && found.q === query ? found.users : [];
  const open = focused && suggestions.length > 0;
  const activeIndex = active.key === key ? Math.min(active.index, suggestions.length - 1) : 0;

  // Put the caret at the end of a pre-filled reply ("@Name ")
  useEffect(() => {
    if (!autoFocus || !ref.current) return;
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  // Ask the server who can be mentioned (debounced; older answers are ignored)
  useEffect(() => {
    if (query === null || !postId) return undefined;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      getMentionable(postId, query.trim(), ctrl.signal)
        .then((d) => setFound({ q: query, users: usersOf(d) }))
        .catch(() => {});
    }, MENTION_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [postId, query]);

  function choose(person) {
    if (!trigger || !person) return;
    const before = text.slice(0, trigger.start);
    const after = text.slice(caret).replace(/^ /, "");
    const inserted = `@${person.name} `;
    const next = (before + inserted + after).slice(0, COMMENT_TEXT_MAX);
    const pos = Math.min(before.length + inserted.length, next.length);
    setText(next);
    setCaret(pos);
    setDismissedAt(trigger.start);
    setMentions((ms) => (ms.some((m) => m.id === person.id) ? ms : [...ms, { id: person.id, name: person.name }]));
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  }

  async function submit(e) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const ok = await onSubmit(body, keptMentions(body, mentions));
      if (ok !== false) {
        setText("");
        setMentions([]);
        setCaret(0);
        setDismissedAt(null);
      }
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e) {
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActive({ key, index: (activeIndex + step + suggestions.length) % suggestions.length });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        choose(suggestions[activeIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissedAt(trigger.start);
        return;
      }
    }
    if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(e);
  }

  const syncCaret = (e) => setCaret(e.target.selectionStart ?? e.target.value.length);

  return (
    <form onSubmit={submit} className="flex items-start gap-2">
      {showAvatar && user && <UserAvatar name={user.name} src={user.avatar} size="h-8 w-8 text-xs" tone="red" />}
      <div className="relative min-w-0 flex-1">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            syncCaret(e);
          }}
          onSelect={syncCaret}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={COMMENT_TEXT_MAX}
          rows={1}
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
          placeholder={placeholder}
          className="block max-h-40 min-h-[2.5rem] w-full resize-y rounded-2xl border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label={t("mentionSuggestions")}
            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-gray-100 bg-white py-1 shadow-lg ring-1 ring-black/5"
          >
            {suggestions.map((u, i) => (
              <li
                key={u.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === activeIndex}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive({ key, index: i })}
                onClick={() => choose(u)}
                className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm ${
                  i === activeIndex ? "bg-blue-50 text-gray-900" : "text-gray-700"
                }`}
              >
                <UserAvatar name={u.name} src={u.avatar} size="h-7 w-7 text-[10px]" />
                <span className="truncate">{u.name}</span>
              </li>
            ))}
          </ul>
        )}
        {text.length > COMMENT_TEXT_MAX - 100 && (
          <span className="mt-0.5 block text-right text-xs text-gray-400">
            {n(text.length)}/{n(COMMENT_TEXT_MAX)}
          </span>
        )}
        {onCancel && (
          <button type="button" onClick={onCancel} className="mt-1 px-1 text-xs font-semibold text-gray-500 hover:underline">
            {t("common:cancel")}
          </button>
        )}
      </div>
      <button
        type="submit"
        disabled={sending || !text.trim()}
        aria-label={sending ? t("sending") : submitLabel || t("send")}
        title={submitLabel || t("send")}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-red text-white transition hover:bg-brand-red-dark disabled:opacity-50"
      >
        <Send size={16} />
      </button>
    </form>
  );
}
