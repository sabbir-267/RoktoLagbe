import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowUp, Newspaper, RefreshCw } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import useT from "../i18n/useT";
import dict from "../i18n/feed";
import { listPosts, POST_KINDS } from "../services/posts";
import { mergePosts } from "../utils/posts";
import PostComposer from "../components/feed/PostComposer";
import PostList from "../components/feed/PostList";
import useInfiniteList from "../components/feed/useInfiniteList";

const PAGE_SIZE = 10;
const NEW_POSTS_CHECK_MS = 60_000;

export default function Feed() {
  const { t, n } = useT(dict);
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();
  const [kind, setKind] = useState("");
  const [reloads, setReloads] = useState(0);
  const [hasNew, setHasNew] = useState(false);

  // Refetch from the top whenever the filter, the viewer or a refresh changes
  const sig = `${kind}|${user?.id ?? "guest"}|${reloads}`;
  const fetchPage = useCallback(
    (cursor) => {
      const params = { limit: PAGE_SIZE };
      if (kind) params.kind = kind;
      if (cursor) params.cursor = cursor;
      return listPosts(params).then((d) => ({ items: d.posts, nextCursor: d.nextCursor }));
    },
    [kind]
  );
  const list = useInfiniteList(sig, fetchPage, { enabled: !authLoading });
  const { ready, error, setItems } = list;

  // Every minute, quietly check whether someone posted something new
  const topId = ready ? list.items[0]?.id : undefined;
  useEffect(() => {
    if (!ready || error) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      const params = { limit: 1 };
      if (kind) params.kind = kind;
      listPosts(params)
        .then((d) => {
          const latest = d.posts?.[0];
          if (latest && latest.id !== topId) setHasNew(true);
        })
        .catch(() => {});
    }, NEW_POSTS_CHECK_MS);
    return () => clearInterval(timer);
  }, [ready, error, topId, kind]);

  const refresh = () => {
    setHasNew(false);
    setReloads((r) => r + 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const chooseKind = (k) => {
    setHasNew(false);
    setKind(k);
  };

  const addToTop = (post) => {
    if (kind && post.kind !== kind) return;
    setItems((posts) => mergePosts([post], posts));
  };

  const filters = [["", t("allKinds")], ...POST_KINDS.map((k) => [k, t(`kind_${k}`)])];

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-brand-blue sm:text-3xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-gray-500">{t("subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={refresh}
          aria-label={t("refresh")}
          title={t("refresh")}
          className="shrink-0 rounded-full p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800"
        >
          <RefreshCw size={20} className={!ready && list.items.length > 0 ? "animate-spin" : ""} />
        </button>
      </div>

      <div className="mt-6">
        {user ? (
          <PostComposer t={t} n={n} onCreated={addToTop} />
        ) : (
          !authLoading && (
            <div className="card flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-gray-900">{t("guestTitle")}</p>
                <p className="mt-0.5 text-sm text-gray-500">{t("guestText")}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Link to="/login" state={{ from: location }} className="btn-primary px-4 py-2">
                  {t("common:login")}
                </Link>
                <Link to="/register" className="btn-secondary px-4 py-2">
                  {t("common:register")}
                </Link>
              </div>
            </div>
          )
        )}
      </div>

      <div className="-mx-4 mt-6 overflow-x-auto px-4" role="group" aria-label={t("filterLabel")}>
        <div className="flex gap-2 pb-1">
          {filters.map(([k, label]) => (
            <button
              key={k || "all"}
              type="button"
              aria-pressed={kind === k}
              onClick={() => chooseKind(k)}
              className={`whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                kind === k
                  ? "border-brand-blue bg-brand-blue text-white"
                  : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {hasNew && (
        <div className="sticky top-20 z-30 mt-4 flex justify-center">
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-blue px-4 py-2 text-sm font-semibold text-white shadow-lg transition hover:bg-brand-blue-dark"
          >
            <ArrowUp size={16} /> {t("newPosts")}
          </button>
        </div>
      )}

      <div className="mt-4">
        <PostList
          list={list}
          t={t}
          accepts={(post) => !kind || post.kind === kind}
          onRetry={refresh}
          empty={
            <div className="card p-10 text-center">
              <Newspaper size={36} className="mx-auto text-gray-300" />
              <p className="mt-3 font-semibold text-gray-800">{kind ? t("emptyKind") : t("empty")}</p>
              {!kind && <p className="mt-1 text-sm text-gray-500">{t("emptyHint")}</p>}
            </div>
          }
        />
      </div>
    </div>
  );
}
