import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowUp, Newspaper, RefreshCw } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import useT from "../i18n/useT";
import dict from "../i18n/feed";
import { listPosts, POST_KINDS } from "../services/posts";
import { mergePosts } from "../utils/posts";
import PostCard from "../components/feed/PostCard";
import PostComposer from "../components/feed/PostComposer";
import Spinner from "../components/Spinner";

const PAGE_SIZE = 10;
const NEW_POSTS_CHECK_MS = 60_000;

// Applies a patch (object or function) to the post with this id
const patchPost = (posts, id, update) =>
  posts.map((p) => (p.id === id ? (typeof update === "function" ? update(p) : { ...p, ...update }) : p));

export default function Feed() {
  const { t, n } = useT(dict);
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();
  const [kind, setKind] = useState("");
  const [reloads, setReloads] = useState(0);
  const [feed, setFeed] = useState({ sig: null, posts: [], nextCursor: null, error: null });
  const [more, setMore] = useState({ loading: false, error: false });
  const [hasNew, setHasNew] = useState(false);
  const loadingMore = useRef(false);
  const sentinelRef = useRef(null);

  // Refetch from the top whenever the filter, the viewer or a refresh changes
  const sig = `${kind}|${user?.id ?? "guest"}|${reloads}`;
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    const params = { limit: PAGE_SIZE };
    if (kind) params.kind = kind;
    listPosts(params)
      .then((d) => {
        if (cancelled) return;
        setFeed({ sig, posts: mergePosts([], d.posts), nextCursor: d.nextCursor || null, error: null });
        setMore({ loading: false, error: false });
        setHasNew(false);
      })
      .catch((err) => !cancelled && setFeed((f) => ({ ...f, sig, error: err })));
    return () => {
      cancelled = true;
    };
  }, [sig, kind, authLoading]);

  const ready = feed.sig === sig;
  const hasMore = ready && !feed.error && Boolean(feed.nextCursor);

  const loadMore = useCallback(() => {
    if (loadingMore.current || !hasMore) return;
    loadingMore.current = true;
    setMore({ loading: true, error: false });
    const params = { limit: PAGE_SIZE, cursor: feed.nextCursor };
    if (kind) params.kind = kind;
    listPosts(params)
      .then((d) => {
        setFeed((f) => (f.sig === sig ? { ...f, posts: mergePosts(f.posts, d.posts), nextCursor: d.nextCursor || null } : f));
        setMore({ loading: false, error: false });
      })
      .catch(() => setMore({ loading: false, error: true }))
      .finally(() => {
        loadingMore.current = false;
      });
  }, [hasMore, feed.nextCursor, kind, sig]);

  // Infinite scroll: load the next page when the sentinel below the list comes near the screen.
  // A fresh observer reports right away, so a short page that leaves it visible keeps loading.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || more.error || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), {
      rootMargin: "800px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadMore, more.error]);

  // Every minute, quietly check whether someone posted something new
  const topId = ready ? feed.posts[0]?.id : undefined;
  useEffect(() => {
    if (!ready || feed.error) return;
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
  }, [ready, feed.error, topId, kind]);

  const refresh = () => {
    setHasNew(false);
    setReloads((r) => r + 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const update = (id, patch) => setFeed((f) => ({ ...f, posts: patchPost(f.posts, id, patch) }));

  const remove = (id) =>
    setFeed((f) => ({
      ...f,
      posts: f.posts
        .filter((p) => p.id !== id)
        // shares of a deleted post now point at nothing
        .map((p) => (p.sharedPost?.id === id ? { ...p, sharedPost: { id, unavailable: true } } : p)),
    }));

  const addToTop = (post) => {
    if (kind && post.kind !== kind) return;
    setFeed((f) => ({ ...f, posts: mergePosts([post], f.posts) }));
  };

  // A re-share appears at the top, and the original's share counter goes up
  const shared = (post) => {
    const original = post.sharedPost;
    setFeed((f) => {
      let posts = f.posts;
      if (original?.id) {
        posts = patchPost(posts, original.id, (p) => ({
          ...p,
          shareCount: typeof original.shareCount === "number" ? original.shareCount : (p.shareCount || 0) + 1,
        }));
      }
      if (!kind || post.kind === kind) posts = mergePosts([post], posts);
      return { ...f, posts };
    });
  };

  const filters = [["", t("allKinds")], ...POST_KINDS.map((k) => [k, t(`kind_${k}`)])];

  let list;
  if (!ready && feed.posts.length === 0) {
    list = <Spinner />;
  } else if (feed.error && ready) {
    list = (
      <div className="card p-8 text-center">
        <p className="text-sm text-red-600">{t("loadFailed")}</p>
        <button type="button" onClick={refresh} className="btn-secondary mt-4">
          <RefreshCw size={16} /> {t("common:tryAgain")}
        </button>
      </div>
    );
  } else if (feed.posts.length === 0) {
    list = (
      <div className="card p-10 text-center">
        <Newspaper size={36} className="mx-auto text-gray-300" />
        <p className="mt-3 font-semibold text-gray-800">{kind ? t("emptyKind") : t("empty")}</p>
        {!kind && <p className="mt-1 text-sm text-gray-500">{t("emptyHint")}</p>}
      </div>
    );
  } else {
    list = (
      <div className={!ready ? "opacity-60 transition" : "transition"}>
        <ul className="space-y-4">
          {feed.posts.map((p) => (
            <li key={p.id}>
              <PostCard
                post={p}
                onUpdate={(patch) => update(p.id, patch)}
                onRemove={remove}
                onShared={shared}
              />
            </li>
          ))}
        </ul>
        <div ref={sentinelRef} aria-hidden="true" className="h-px" />
        <div className="mt-6 flex flex-col items-center gap-2 text-sm text-gray-500">
          {more.loading ? (
            <span className="flex items-center gap-2">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-red-100 border-t-brand-red" />
              {t("loadingMore")}
            </span>
          ) : hasMore ? (
            <>
              {more.error && <span className="text-red-600">{t("loadFailed")}</span>}
              <button type="button" onClick={loadMore} className="btn-secondary px-6 py-2">
                {more.error ? t("common:tryAgain") : t("loadMore")}
              </button>
            </>
          ) : (
            ready && <span>{t("endOfFeed")}</span>
          )}
        </div>
      </div>
    );
  }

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
          <RefreshCw size={20} className={!ready && feed.posts.length > 0 ? "animate-spin" : ""} />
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
              onClick={() => setKind(k)}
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

      <div className="mt-4">{list}</div>
    </div>
  );
}
