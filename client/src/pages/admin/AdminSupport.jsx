import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { ArrowLeft, CheckCircle2, RotateCcw, Phone, Mail, Headset } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useChatEvent } from "../../context/MessagesContext";
import {
  listSupportThreads, getSupportThread, replyToSupportThread, markSupportThreadRead, setSupportThreadStatus,
} from "../../services/support";
import { parseError } from "../../utils/errors";
import { playMessageSound } from "../../utils/notificationSound";
import Spinner from "../../components/Spinner";
import SelectField from "../../components/SelectField";
import UserAvatar from "../../components/UserAvatar";
import ChatPanel from "../../components/support/ChatPanel";
import SupportLogo from "../../components/support/SupportLogo";
import SearchBox from "./SearchBox";

const LOCALE = "en-GB";
const LABELS = {
  older: "Load earlier messages", empty: "No messages yet.", today: "Today", yesterday: "Yesterday",
  seen: "Seen", placeholder: "Reply as Rokto Lagbe Support…", send: "Send",
};
const ROLE = { user: "User", admin: "Admin", bank_staff: "Blood bank staff", doctor: "Doctor" };
const addUnique = (list, m) => (list.some((x) => String(x.id) === String(m.id)) ? list : [...list, m]);

function when(v) {
  if (!v) return "";
  const d = new Date(v);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
}

// Every user's live chat with support. Admins reply as "Rokto Lagbe Support"; the user never
// sees which admin it was, but admins see each other's names on replies.
export default function AdminSupport({ onUnreadChange }) {
  const [filters, setFilters] = useState({ status: "open", q: "" });
  const [list, setList] = useState({ status: "loading", threads: [] });
  const [selected, setSelected] = useState(null);

  const loadList = useCallback(() => {
    const params = {};
    if (filters.status) params.status = filters.status;
    if (filters.q) params.q = filters.q;
    return listSupportThreads(params)
      .then((d) => {
        setList({ status: "ready", threads: d.threads });
        onUnreadChange?.(d.unreadThreads);
      })
      .catch((err) => setList({ status: "error", threads: [], error: err }));
  }, [filters, onUnreadChange]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  // Live: new messages and read/status changes from users and other admins
  useChatEvent("support:admin", ({ thread, message }) => {
    setList((l) => {
      const others = l.threads.filter((x) => x.id !== thread.id);
      const fits = !filters.status || thread.status === filters.status;
      return { ...l, threads: fits ? (message ? [thread, ...others] : l.threads.map((x) => (x.id === thread.id ? thread : x))) : others };
    });
    if (message?.from === "user" && selected !== thread.id) playMessageSound();
    // Ask for the waiting count again (cheap) so the tab badge stays right
    if (message || thread.unread === 0) listSupportThreads({ status: "open" }).then((d) => onUnreadChange?.(d.unreadThreads)).catch(() => {});
  });

  return (
    <section className="grid gap-4 lg:grid-cols-[340px_1fr]">
      <div className={selected ? "hidden lg:block" : ""}>
        <div className="grid grid-cols-[1fr_130px] gap-2">
          <SearchBox placeholder="Name, phone or email" onSearch={(q) => setFilters((f) => ({ ...f, q }))} />
          <SelectField label="Status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
            <option value="open">Open</option>
            <option value="closed">Solved</option>
            <option value="">All</option>
          </SelectField>
        </div>
        {list.status === "loading" ? (
          <Spinner className="py-10" />
        ) : list.status === "error" ? (
          <p className="mt-4 text-sm text-red-600">{parseError(list.error).message}</p>
        ) : list.threads.length === 0 ? (
          <p className="card mt-4 p-6 text-center text-sm text-gray-500">No support chats here.</p>
        ) : (
          <ul className="card mt-4 divide-y divide-gray-100 overflow-hidden">
            {list.threads.map((th) => (
              <li key={th.id}>
                <button
                  type="button"
                  onClick={() => setSelected(th.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-gray-50 ${
                    selected === th.id ? "bg-blue-50" : ""
                  }`}
                >
                  <UserAvatar name={th.user?.name} src={th.user?.avatar} size="h-10 w-10 text-sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`truncate text-sm ${th.unread ? "font-bold text-gray-900" : "font-semibold text-gray-800"}`}>
                        {th.user?.name || "Deleted account"}
                      </span>
                      <span className="shrink-0 text-xs text-gray-400">{when(th.lastMessage?.at)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`truncate text-xs ${th.unread ? "font-semibold text-gray-700" : "text-gray-500"}`}>
                        {th.lastMessage?.fromSupport ? "Support: " : ""}
                        {th.lastMessage?.text}
                      </span>
                      {th.unread > 0 && (
                        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-red px-1.5 text-[11px] font-bold text-white">
                          {th.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={selected ? "" : "hidden lg:block"}>
        {selected ? (
          <ThreadPane key={selected} id={selected} onBack={() => setSelected(null)} />
        ) : (
          <div className="card flex h-full min-h-[300px] flex-col items-center justify-center p-8 text-center text-sm text-gray-500">
            <Headset size={32} className="mb-3 text-gray-300" />
            Choose a chat to read and reply. Replies are sent as “Rokto Lagbe Support”, so users don't see which admin answered.
          </div>
        )}
      </div>
    </section>
  );
}

function ThreadPane({ id, onBack }) {
  const { user: me } = useAuth();
  const [state, setState] = useState({ status: "loading", thread: null, messages: [], hasMore: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSupportThread(id)
      .then((d) => {
        if (cancelled) return;
        setState({ status: "ready", thread: d.thread, messages: d.messages, hasMore: d.hasMore });
        if (d.thread.unread > 0) markSupportThreadRead(id).catch(() => {});
      })
      .catch((err) => !cancelled && setState((s) => ({ ...s, status: "error", error: err })));
    return () => {
      cancelled = true;
    };
  }, [id]);

  useChatEvent("support:admin", ({ thread, message }) => {
    if (thread.id !== id) return;
    setState((s) => ({ ...s, thread, messages: message ? addUnique(s.messages, message) : s.messages }));
    if (message?.from === "user" && document.visibilityState === "visible") markSupportThreadRead(id).catch(() => {});
  });

  const loadOlder = async () => {
    const first = state.messages[0];
    if (!first) return;
    try {
      const d = await getSupportThread(id, { before: first.createdAt });
      setState((s) => ({ ...s, messages: [...d.messages, ...s.messages], hasMore: d.hasMore }));
    } catch (err) {
      toast.error(parseError(err).message);
    }
  };

  const send = async (text) => {
    try {
      const d = await replyToSupportThread(id, text);
      setState((s) => ({ ...s, thread: d.thread, messages: addUnique(s.messages, d.message) }));
    } catch (err) {
      toast.error(parseError(err).message);
      throw err;
    }
  };

  const toggleStatus = async () => {
    setBusy(true);
    try {
      const d = await setSupportThreadStatus(id, state.thread.status === "closed" ? "open" : "closed");
      setState((s) => ({ ...s, thread: d.thread }));
      toast.success(d.thread.status === "closed" ? "Marked as solved" : "Chat reopened");
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
    }
  };

  if (state.status === "loading") return <Spinner className="py-16" />;
  if (state.status === "error") return <p className="text-sm text-red-600">{parseError(state.error).message}</p>;

  const { thread } = state;
  const u = thread.user;
  const closed = thread.status === "closed";
  const header = (
    <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-4 py-3">
      <button type="button" onClick={onBack} aria-label="Back to chats" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 lg:hidden">
        <ArrowLeft size={20} />
      </button>
      <UserAvatar name={u?.name} src={u?.avatar} size="h-11 w-11 text-sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-gray-900">{u?.name || "Deleted account"}</p>
        <p className="flex flex-wrap gap-x-3 text-xs text-gray-500">
          {u?.role && <span>{ROLE[u.role] || u.role}</span>}
          {u?.phone && (
            <a href={`tel:${u.phone}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
              <Phone size={12} /> {u.phone}
            </a>
          )}
          {u?.email && (
            <a href={`mailto:${u.email}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
              <Mail size={12} /> {u.email}
            </a>
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={toggleStatus}
        disabled={busy}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition disabled:opacity-60 ${
          closed ? "border border-gray-300 text-gray-700 hover:bg-gray-50" : "bg-green-600 text-white hover:bg-green-700"
        }`}
      >
        {closed ? <RotateCcw size={15} /> : <CheckCircle2 size={15} />}
        {closed ? "Reopen" : "Mark solved"}
      </button>
    </div>
  );

  return (
    <ChatPanel
      header={header}
      messages={state.messages.map((m) => ({
        ...m,
        mine: m.from === "support",
        label: m.from === "support" ? (m.by === me?.name ? "You, as Rokto Lagbe Support" : `${m.by}, as Rokto Lagbe Support`) : undefined,
      }))}
      otherLabel={u?.name}
      otherAvatar={<UserAvatar name={u?.name} src={u?.avatar} size="h-8 w-8 text-xs" />}
      myAvatar={<SupportLogo />}
      seenAt={thread.seenAt}
      hasMore={state.hasMore}
      onLoadOlder={loadOlder}
      onSend={send}
      locale={LOCALE}
      labels={LABELS}
      height="h-[55vh] min-h-[340px]"
    />
  );
}
