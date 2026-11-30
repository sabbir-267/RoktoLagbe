import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Newspaper, UserX } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import useT from "../i18n/useT";
import dict from "../i18n/feed";
import { getPostAuthor, listPosts } from "../services/posts";
import PostList from "../components/feed/PostList";
import useInfiniteList from "../components/feed/useInfiniteList";
import UserAvatar from "../components/UserAvatar";

const PAGE_SIZE = 10;

const ROLE_BADGE = {
  doctor: "bg-teal-50 text-teal-700",
  bank_staff: "bg-blue-50 text-brand-blue",
  admin: "bg-gray-100 text-gray-700",
};

// One person's posts (/feed/user/:userId): a small header, then their posts like the feed
export default function FeedUser() {
  const { userId } = useParams();
  const { t } = useT(dict);
  const { user, loading: authLoading } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [head, setHead] = useState({ sig: null, author: null, postCount: 0, error: null });
  const sig = `${userId}|${user?.id ?? "guest"}|${reloads}`;

  useEffect(() => {
    if (authLoading) return undefined;
    let cancelled = false;
    getPostAuthor(userId)
      .then((d) => !cancelled && setHead({ sig, author: d.author || null, postCount: d.postCount || 0, error: d.author ? null : "missing" }))
      .catch((err) => !cancelled && setHead({ sig, author: null, postCount: 0, error: err }));
    return () => {
      cancelled = true;
    };
  }, [userId, sig, authLoading]);

  const fetchPage = useCallback(
    (cursor) => {
      const params = { limit: PAGE_SIZE, author: userId };
      if (cursor) params.cursor = cursor;
      return listPosts(params).then((d) => ({ items: d.posts, nextCursor: d.nextCursor }));
    },
    [userId]
  );
  const list = useInfiniteList(sig, fetchPage, { enabled: !authLoading });

  const headReady = head.sig === sig;
  const status = head.error?.response?.status;
  const notFound = headReady && (head.error === "missing" || status === 404 || status === 400);
  const author = headReady ? head.author : null;
  const isMe = user && author && user.id === author.id;
  const retry = () => setReloads((r) => r + 1);

  let header;
  if (!headReady) {
    header = (
      <div className="card flex items-center gap-4 p-5" aria-hidden="true">
        <div className="h-16 w-16 animate-pulse rounded-full bg-gray-100" />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-40 animate-pulse rounded bg-gray-100" />
          <div className="h-3 w-24 animate-pulse rounded bg-gray-100" />
        </div>
      </div>
    );
  } else if (author) {
    header = (
      <div className="card flex items-center gap-4 p-5">
        <UserAvatar name={author.name} src={author.avatar} size="h-16 w-16 text-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold text-gray-900">{author.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {author.isDonor && (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-brand-red">{t("donor")}</span>
            )}
            {ROLE_BADGE[author.role] && (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE[author.role]}`}>
                {t(`role_${author.role}`)}
              </span>
            )}
            <span className="text-sm text-gray-500">{t("postCount", { count: head.postCount })}</span>
          </div>
        </div>
      </div>
    );
  } else if (!notFound) {
    header = (
      <div className="card p-6 text-center">
        <p className="text-sm text-red-600">{t("loadFailed")}</p>
        <button type="button" onClick={retry} className="btn-secondary mt-4">
          {t("common:tryAgain")}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-10">
      <Link to="/feed" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-blue hover:underline">
        <ArrowLeft size={16} /> {t("backToFeed")}
      </Link>

      {notFound ? (
        <div className="card mt-6 p-10 text-center">
          <UserX size={36} className="mx-auto text-gray-300" />
          <p className="mt-3 font-semibold text-gray-800">{t("personNotFound")}</p>
          <p className="mt-1 text-sm text-gray-500">{t("personNotFoundText")}</p>
        </div>
      ) : (
        <>
          <div className="mt-6">{header}</div>
          <div className="mt-6">
            <PostList
              list={list}
              t={t}
              accepts={(post) => post.author?.id === userId}
              onRetry={retry}
              onRemoved={() => setHead((h) => ({ ...h, postCount: Math.max(0, h.postCount - 1) }))}
              empty={
                <div className="card p-10 text-center">
                  <Newspaper size={36} className="mx-auto text-gray-300" />
                  <p className="mt-3 font-semibold text-gray-800">{isMe ? t("noPostsMine") : t("noPostsPerson")}</p>
                </div>
              }
            />
          </div>
        </>
      )}
    </div>
  );
}
