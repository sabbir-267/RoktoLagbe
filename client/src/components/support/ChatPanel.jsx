import { useLayoutEffect, useRef, useState } from "react";
import { Send, CheckCheck } from "lucide-react";

const MAX_LEN = 2000;

const dayOf = (v) => new Date(v).toDateString();
function dayLabel(v, locale, labels) {
  const d = new Date(v);
  if (d.toDateString() === new Date().toDateString()) return labels.today;
  if (d.toDateString() === new Date(Date.now() - 86400000).toDateString()) return labels.yesterday;
  return d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

// A support conversation: day separators, bubbles, "Seen" under my last message, and a composer.
// messages: [{ id, text, createdAt, mine, label? }]  (label = small name above someone else's bubble)
export default function ChatPanel({
  header, messages, otherAvatar, myAvatar, seenAt, hasMore, onLoadOlder, onSend, labels, locale,
  notice, footerNote, otherLabel, height = "h-[60vh] min-h-[360px]",
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);
  const keepOffset = useRef(null);
  const stick = useRef(true);
  const lastId = messages[messages.length - 1]?.id;

  // Stay at the bottom for new messages; keep the place when older ones load above
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepOffset.current != null) {
      el.scrollTop = el.scrollHeight - keepOffset.current;
      keepOffset.current = null;
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, lastId]);

  const loadOlder = async () => {
    const el = listRef.current;
    keepOffset.current = el ? el.scrollHeight - el.scrollTop : null;
    await onLoadOlder();
  };

  const send = async (e) => {
    e?.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    stick.current = true;
    try {
      await onSend(value);
      setText("");
    } finally {
      setSending(false);
    }
  };

  const lastMine = [...messages].reverse().find((m) => m.mine);
  const seen = lastMine && seenAt && new Date(seenAt) >= new Date(lastMine.createdAt);

  return (
    <div className="card flex flex-col overflow-hidden">
      {header}
      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className={`${height} space-y-1 overflow-y-auto px-3 py-4 sm:px-5`}
        aria-live="polite"
      >
        {hasMore && (
          <div className="pb-2 text-center">
            <button type="button" onClick={loadOlder} className="text-xs font-semibold text-brand-blue hover:underline">
              {labels.older}
            </button>
          </div>
        )}
        {messages.length === 0 && <p className="mx-auto max-w-sm py-10 text-center text-sm text-gray-500">{labels.empty}</p>}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt);
          const firstOfRun = newDay || !prev || prev.mine !== m.mine || prev.label !== m.label;
          const time = new Date(m.createdAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
          return (
            <div key={m.id}>
              {newDay && (
                <p className="py-3 text-center text-xs font-semibold text-gray-400">{dayLabel(m.createdAt, locale, labels)}</p>
              )}
              {m.mine ? (
                <div className={`flex items-end justify-end gap-2 ${firstOfRun ? "mt-3" : ""}`}>
                  <div className="max-w-[80%] rounded-2xl rounded-br-md bg-brand-blue px-4 py-2.5 text-white shadow-sm">
                    {m.label && firstOfRun && <p className="mb-0.5 text-[11px] font-semibold text-blue-100">{m.label}</p>}
                    <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.text}</p>
                    <p className="mt-1 text-right text-[11px] text-blue-100">{time}</p>
                  </div>
                  <span className={`w-8 shrink-0 ${firstOfRun ? "" : "invisible"}`}>{myAvatar}</span>
                </div>
              ) : (
                <div className={firstOfRun ? "mt-3" : ""}>
                  {firstOfRun && (otherLabel || m.label) && (
                    <p className="mb-1 ml-10 text-xs font-semibold text-gray-500">{m.label || otherLabel}</p>
                  )}
                  <div className="flex items-end gap-2">
                    <span className={`w-8 shrink-0 ${firstOfRun ? "" : "invisible"}`}>{otherAvatar}</span>
                    <div className="max-w-[80%] rounded-2xl rounded-bl-md border border-green-200 bg-green-50 px-4 py-2.5 text-gray-800">
                      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.text}</p>
                      <p className="mt-1 text-right text-[11px] text-gray-400">{time}</p>
                    </div>
                  </div>
                </div>
              )}
              {m === lastMine && seen && (
                <p className="mr-10 mt-1 flex items-center justify-end gap-1 text-xs text-gray-400">
                  <CheckCheck size={14} className="text-brand-blue" /> {labels.seen}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {notice}
      <form onSubmit={send} className="flex items-end gap-3 border-t border-gray-100 bg-gray-50 p-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_LEN))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
          rows={2}
          maxLength={MAX_LEN}
          placeholder={labels.placeholder}
          aria-label={labels.placeholder}
          className="min-h-12 flex-1 resize-none rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-[15px] outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          aria-label={labels.send}
          title={labels.send}
          className="flex h-12 w-14 shrink-0 items-center justify-center rounded-xl bg-brand-blue text-white transition hover:bg-brand-blue-dark disabled:opacity-50"
        >
          <Send size={20} />
        </button>
      </form>
      {footerNote}
    </div>
  );
}
