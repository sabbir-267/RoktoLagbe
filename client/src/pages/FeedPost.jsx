import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Newspaper } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import useT from "../i18n/useT";
import dict from "../i18n/feed";
import { getPost } from "../services/posts";
import PostCard from "../components/feed/PostCard";
import Spinner from "../components/Spinner";

// One post with its comments open: the target of shared links (/feed/:id) and of
// notifications about a comment (/feed/:id?comment=<commentId>, scrolled to and highlighted)
export default function FeedPost() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const focusCommentId = searchParams.get("comment") || null;
  const { t } = useT(dict);
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [attempt, setAttempt] = useState(0);
  const [res, setRes] = useState({ sig: null, post: null, error: null });
  const sig = `${id}|${user?.id ?? "guest"}|${attempt}`;

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    getPost(id)
      .then((d) => !cancelled && setRes({ sig, post: d.post || null, error: d.post ? null : "missing" }))
      .catch((err) => !cancelled && setRes({ sig, post: null, error: err }));
    return () => {
      cancelled = true;
    };
  }, [id, sig, authLoading]);

  const loading = res.sig !== sig && !(res.post && res.post.id === id);
  const status = res.error?.response?.status;
  const notFound = res.error === "missing" || status === 404 || status === 400;

  const update = (patch) =>
    setRes((r) => (r.post ? { ...r, post: typeof patch === "function" ? patch(r.post) : { ...r.post, ...patch } } : r));

  let body;
  if (loading) {
    body = <Spinner />;
  } else if (res.error || !res.post) {
    body = (
      <div className="card mt-6 p-10 text-center">
        <Newspaper size={36} className="mx-auto text-gray-300" />
        {notFound ? (
          <>
            <p className="mt-3 font-semibold text-gray-800">{t("notFound")}</p>
            <p className="mt-1 text-sm text-gray-500">{t("notFoundText")}</p>
          </>
        ) : (
          <>
            <p className="mt-3 text-sm text-red-600">{t("loadFailed")}</p>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className="btn-secondary mt-4">
              {t("common:tryAgain")}
            </button>
          </>
        )}
      </div>
    );
  } else {
    body = (
      <div className="mt-6">
        <PostCard
          key={`${res.post.id}|${focusCommentId || ""}`}
          post={res.post}
          initialCommentsOpen
          focusCommentId={focusCommentId}
          onUpdate={update}
          onRemove={() => navigate("/feed", { replace: true })}
          onShared={(shared) =>
            shared?.sharedPost?.id === res.post.id &&
            update((p) => ({
              ...p,
              shareCount:
                typeof shared.sharedPost.shareCount === "number" ? shared.sharedPost.shareCount : (p.shareCount || 0) + 1,
            }))
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <Link to="/feed" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-blue hover:underline">
        <ArrowLeft size={16} /> {t("backToFeed")}
      </Link>
      {body}
    </div>
  );
}
