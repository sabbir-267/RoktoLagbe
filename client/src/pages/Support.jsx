import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Info } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useChatEvent } from "../context/MessagesContext";
import { getMySupport, sendToSupport, markSupportRead } from "../services/support";
import { parseError } from "../utils/errors";
import { playMessageSound } from "../utils/notificationSound";
import useT from "../i18n/useT";
import dict from "../i18n/support";
import Spinner from "../components/Spinner";
import UserAvatar from "../components/UserAvatar";
import ChatPanel from "../components/support/ChatPanel";
import SupportLogo from "../components/support/SupportLogo";

const addUnique = (list, m) => (list.some((x) => String(x.id) === String(m.id)) ? list : [...list, m]);

// The user's live chat with "Rokto Lagbe Support". Replies come from the admin team, but the
// user only ever sees "Rokto Lagbe Support".
export default function Support() {
  const { t, locale } = useT(dict);
  const { user } = useAuth();
  const [state, setState] = useState({ status: "loading", thread: null, messages: [], hasMore: false });

  const markRead = useCallback(() => {
    markSupportRead().catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    getMySupport()
      .then((d) => {
        if (cancelled) return;
        setState({ status: "ready", thread: d.thread, messages: d.messages, hasMore: d.hasMore });
        if (d.thread.unread > 0) markRead();
      })
      .catch(() => !cancelled && setState((s) => ({ ...s, status: "error" })));
    return () => {
      cancelled = true;
    };
  }, [markRead]);

  useChatEvent("support:message", ({ message, thread }) => {
    setState((s) => ({ ...s, thread, messages: addUnique(s.messages, message) }));
    if (message.from === "support") {
      if (document.visibilityState === "visible") markRead();
      else playMessageSound();
    }
  });
  useChatEvent("support:read", ({ thread }) => setState((s) => ({ ...s, thread })));

  // Read what arrived while the tab was in the background
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && state.thread?.unread > 0 && markRead();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [state.thread?.unread, markRead]);

  const loadOlder = async () => {
    const first = state.messages[0];
    if (!first) return;
    try {
      const d = await getMySupport({ before: first.createdAt });
      setState((s) => ({ ...s, messages: [...d.messages, ...s.messages], hasMore: d.hasMore }));
    } catch (err) {
      toast.error(parseError(err).message);
    }
  };

  const send = async (text) => {
    try {
      const d = await sendToSupport(text);
      setState((s) => ({ ...s, thread: d.thread, messages: addUnique(s.messages, d.message) }));
    } catch (err) {
      toast.error(parseError(err).message);
      throw err;
    }
  };

  if (state.status === "loading") return <Spinner className="py-20" />;
  if (state.status === "error") return <p className="mx-auto max-w-2xl px-4 py-16 text-center text-red-600">{t("loadError")}</p>;

  const closed = state.thread?.status === "closed";
  const header = (
    <div className="flex items-center gap-4 border-b border-gray-100 px-4 py-4 sm:px-5">
      <SupportLogo size="h-14 w-14" />
      <div className="min-w-0 flex-1">
        <h1 className="text-lg font-bold text-gray-900">{t("title")}</h1>
        <p className="text-sm text-gray-500">{t("subtitle")}</p>
      </div>
      <span
        className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${
          closed ? "bg-gray-100 text-gray-600" : "bg-green-50 text-green-700"
        }`}
      >
        {closed ? t("closed") : t("open")}
      </span>
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl px-3 py-6 sm:px-4 sm:py-10">
      <ChatPanel
        header={header}
        messages={state.messages.map((m) => ({ ...m, mine: m.from === "me" }))}
        otherLabel={t("title")}
        otherAvatar={<SupportLogo />}
        myAvatar={<UserAvatar name={user?.name} src={user?.avatar} size="h-8 w-8 text-xs" tone="red" />}
        seenAt={state.thread?.seenAt}
        hasMore={state.hasMore}
        onLoadOlder={loadOlder}
        onSend={send}
        locale={locale}
        labels={{
          older: t("older"), empty: t("empty"), today: t("today"), yesterday: t("yesterday"),
          seen: t("seen"), placeholder: t("placeholder"), send: t("send"),
        }}
        notice={closed && state.messages.length > 0 ? (
          <p className="border-t border-gray-100 bg-gray-50 px-4 py-2 text-center text-xs text-gray-500">{t("closedNote")}</p>
        ) : null}
      />
      <p className="mt-4 flex items-start gap-2 px-1 text-sm text-gray-500">
        <Info size={18} className="mt-0.5 shrink-0" /> {t("note")}
      </p>
    </div>
  );
}
