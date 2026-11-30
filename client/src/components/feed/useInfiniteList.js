import { useCallback, useEffect, useRef, useState } from "react";
import { mergePosts } from "../../utils/posts";

/**
 * A cursor-paged list that loads its first page whenever `sig` changes and the next page when
 * the sentinel element comes near the screen (IntersectionObserver), or on loadMore().
 *
 *  fetchPage(cursor|null) → Promise<{ items, nextCursor, extra? }>   (the latest one is used)
 *
 * Returns { items, ready, error, extra, hasMore, more: { loading, error }, loadMore, sentinelRef, setItems }.
 * While a new `sig` loads, the previous items stay (ready = false) so the page doesn't jump.
 */
export default function useInfiniteList(sig, fetchPage, { enabled = true, rootMargin = "800px 0px" } = {}) {
  const [state, setState] = useState({ sig: null, items: [], nextCursor: null, error: null, extra: null });
  const [more, setMore] = useState({ loading: false, error: false });
  const fetchRef = useRef(fetchPage);
  const loadingMore = useRef(false);
  const sentinelRef = useRef(null);

  useEffect(() => {
    fetchRef.current = fetchPage;
  }, [fetchPage]);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    fetchRef
      .current(null)
      .then((d) => {
        if (cancelled) return;
        setState({ sig, items: mergePosts([], d?.items), nextCursor: d?.nextCursor || null, error: null, extra: d?.extra ?? null });
        setMore({ loading: false, error: false });
      })
      .catch((err) => !cancelled && setState((s) => ({ ...s, sig, error: err })));
    return () => {
      cancelled = true;
    };
  }, [sig, enabled]);

  const ready = state.sig === sig;
  const hasMore = ready && !state.error && Boolean(state.nextCursor);

  const loadMore = useCallback(() => {
    if (loadingMore.current || !hasMore) return;
    loadingMore.current = true;
    setMore({ loading: true, error: false });
    fetchRef
      .current(state.nextCursor)
      .then((d) => {
        setState((s) =>
          s.sig === sig
            ? { ...s, items: mergePosts(s.items, d?.items), nextCursor: d?.nextCursor || null, extra: d?.extra ?? s.extra }
            : s
        );
        setMore({ loading: false, error: false });
      })
      .catch(() => setMore({ loading: false, error: true }))
      .finally(() => {
        loadingMore.current = false;
      });
  }, [hasMore, state.nextCursor, sig]);

  // A fresh observer reports right away, so a short page that leaves the sentinel visible keeps loading.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || more.error || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loadMore, more.error, rootMargin]);

  const setItems = useCallback((fn) => setState((s) => ({ ...s, items: fn(s.items) })), []);

  return {
    items: state.items,
    ready,
    error: ready ? state.error : null,
    extra: state.extra,
    hasMore,
    more,
    loadMore,
    sentinelRef,
    setItems,
  };
}
