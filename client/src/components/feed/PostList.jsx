import { RefreshCw } from "lucide-react";
import { mergePosts } from "../../utils/posts";
import Spinner from "../Spinner";
import PostCard from "./PostCard";

// Applies a patch (object or function) to the post with this id
const patchPost = (posts, id, update) =>
  posts.map((p) => (p.id === id ? (typeof update === "function" ? update(p) : { ...p, ...update }) : p));

/**
 * The infinite list of post cards used by the feed and by a person's posts page.
 *  list           from useInfiniteList()
 *  accepts(post)  whether a new re-share by the viewer belongs in this list (added at the top)
 *  empty          what to show when there are no posts
 *  onRetry()      reload after an error
 *  onRemoved(id)  a post in the list was deleted
 */
export default function PostList({ list, t, accepts, empty, onRetry, onRemoved }) {
  const { items: posts, ready, error, hasMore, more, loadMore, sentinelRef, setItems } = list;

  const update = (id, patch) => setItems((ps) => patchPost(ps, id, patch));

  const remove = (id) => {
    setItems((ps) =>
      ps
        .filter((p) => p.id !== id)
        // shares of a deleted post now point at nothing
        .map((p) => (p.sharedPost?.id === id ? { ...p, sharedPost: { id, unavailable: true } } : p))
    );
    onRemoved?.(id);
  };

  // A re-share appears at the top (when it belongs here), and the original's share counter goes up
  const shared = (post) => {
    const original = post.sharedPost;
    setItems((ps) => {
      let out = ps;
      if (original?.id) {
        out = patchPost(out, original.id, (p) => ({
          ...p,
          shareCount: typeof original.shareCount === "number" ? original.shareCount : (p.shareCount || 0) + 1,
        }));
      }
      if (!accepts || accepts(post)) out = mergePosts([post], out);
      return out;
    });
  };

  if (!ready && posts.length === 0) return <Spinner />;
  if (error) {
    return (
      <div className="card p-8 text-center">
        <p className="text-sm text-red-600">{t("loadFailed")}</p>
        <button type="button" onClick={onRetry} className="btn-secondary mt-4">
          <RefreshCw size={16} /> {t("common:tryAgain")}
        </button>
      </div>
    );
  }
  if (posts.length === 0) return empty;

  return (
    <div className={!ready ? "opacity-60 transition" : "transition"}>
      <ul className="space-y-4">
        {posts.map((p) => (
          <li key={p.id}>
            <PostCard post={p} onUpdate={(patch) => update(p.id, patch)} onRemove={remove} onShared={shared} />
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
