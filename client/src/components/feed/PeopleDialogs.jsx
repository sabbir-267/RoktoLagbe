import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { listReactions, listShares, REACTIONS } from "../../services/posts";
import { countsOf, REACTION_EMOJI, timeAgo, userPostsPath } from "../../utils/posts";
import UserAvatar from "../UserAvatar";
import FeedModal from "./FeedModal";
import useInfiniteList from "./useInfiniteList";

// The bottom of a dialog list: spinner, "Load more" / retry, or nothing
function ListFooter({ sentinelRef, more, hasMore, loadMore, t }) {
  return (
    <>
      <div ref={sentinelRef} aria-hidden="true" className="h-px" />
      {more.loading ? (
        <div className="flex justify-center py-3">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-red-100 border-t-brand-red" />
        </div>
      ) : (
        hasMore && (
          <div className="flex justify-center py-2">
            <button type="button" onClick={loadMore} className="text-sm font-semibold text-brand-blue hover:underline">
              {more.error ? t("common:tryAgain") : t("loadMore")}
            </button>
          </div>
        )
      )}
    </>
  );
}

function ListState({ list, t, empty }) {
  if (!list.ready) {
    return (
      <div className="flex justify-center py-8">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-red-100 border-t-brand-red" />
      </div>
    );
  }
  if (list.error) return <p className="py-6 text-center text-sm text-red-600">{t("peopleFailed")}</p>;
  if (list.items.length === 0) return <p className="py-6 text-center text-sm text-gray-500">{empty}</p>;
  return null;
}

function PersonName({ person, onClose }) {
  if (!person?.id) return <span className="truncate font-semibold text-gray-900">{person?.name}</span>;
  return (
    <Link to={userPostsPath(person.id)} onClick={onClose} className="truncate font-semibold text-gray-900 hover:underline">
      {person.name}
    </Link>
  );
}

// Who reacted: tabs All · ❤️ n · 🤝 n · ✨ n, newest first, infinite scroll
export function ReactionsDialog({ post, t, n, onClose }) {
  const [tab, setTab] = useState("");
  const fetchPage = useCallback(
    (cursor) =>
      listReactions(post.id, { type: tab || undefined, cursor }).then((d) => ({
        items: (d?.reactions || []).filter((r) => r?.user).map((r) => ({ ...r, id: r.user.id || r.user.name })),
        nextCursor: d?.nextCursor,
        extra: { counts: d?.counts, total: d?.total },
      })),
    [post.id, tab]
  );
  const list = useInfiniteList(`${post.id}|${tab}`, fetchPage, { rootMargin: "200px 0px" });
  const counts = list.extra?.counts ? countsOf({ reactionCounts: list.extra.counts }) : countsOf(post);
  const total = typeof list.extra?.total === "number" ? list.extra.total : (post.reactionTotal ?? 0);

  const tabs = [["", t("allReactions"), total], ...REACTIONS.filter((r) => counts[r] > 0 || tab === r).map((r) => [r, REACTION_EMOJI[r], counts[r]])];

  return (
    <FeedModal title={t("reactionsTitle")} closeLabel={t("common:close")} onClose={onClose}>
      <div role="tablist" aria-label={t("reactionsTitle")} className="-mx-1 flex gap-1 overflow-x-auto border-b border-gray-100 pb-2">
        {tabs.map(([key, label, count]) => (
          <button
            key={key || "all"}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-label={key ? `${t(`react_${key}`)} ${n(count)}` : `${label} ${n(count)}`}
            onClick={() => setTab(key)}
            className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium transition ${
              tab === key ? "bg-brand-blue text-white" : "text-gray-600 hover:bg-gray-100"
            }`}
          >
            <span aria-hidden="true">{label}</span>
            <span aria-hidden="true">{n(count)}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-2">
        <ListState list={list} t={t} empty={t("noReactions")} />
        {list.ready && !list.error && list.items.length > 0 && (
          <ul className="divide-y divide-gray-50">
            {list.items.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <span className="relative shrink-0">
                  <UserAvatar name={r.user.name} src={r.user.avatar} size="h-10 w-10 text-sm" />
                  <span
                    className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[11px] shadow ring-1 ring-black/5"
                    title={t(`react_${r.type}`)}
                  >
                    {REACTION_EMOJI[r.type]}
                  </span>
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <PersonName person={r.user} onClose={onClose} />
                  {r.user.isDonor && <span className="text-xs text-brand-red">{t("donor")}</span>}
                </div>
                <span className="sr-only">{t(`react_${r.type}`)}</span>
              </li>
            ))}
          </ul>
        )}
        {list.ready && !list.error && <ListFooter sentinelRef={list.sentinelRef} more={list.more} hasMore={list.hasMore} loadMore={list.loadMore} t={t} />}
      </div>
    </FeedModal>
  );
}

// Who shared: re-shares to the feed (with their note), plus "and N people shared the link"
export function SharesDialog({ post, t, date, onClose }) {
  const fetchPage = useCallback(
    (cursor) =>
      listShares(post.id, cursor).then((d) => ({
        items: d?.shares || [],
        nextCursor: d?.nextCursor,
        extra: { total: d?.total, linkShares: d?.linkShares },
      })),
    [post.id]
  );
  const list = useInfiniteList(post.id, fetchPage, { rootMargin: "200px 0px" });
  const linkShares = Math.max(0, Number(list.extra?.linkShares) || 0);
  const showLinkOnly = list.ready && !list.error && list.items.length === 0 && linkShares > 0;

  return (
    <FeedModal title={t("sharesTitle")} closeLabel={t("common:close")} onClose={onClose}>
      {showLinkOnly ? (
        <p className="py-6 text-center text-sm text-gray-500">{t("linkSharesOnly", { count: linkShares })}</p>
      ) : (
        <ListState list={list} t={t} empty={t("noShares")} />
      )}
      {list.ready && !list.error && list.items.length > 0 && (
        <ul className="divide-y divide-gray-50">
          {list.items.map((s) => (
            <li key={s.id} className="flex items-start gap-3 py-3">
              <UserAvatar name={s.author?.name} src={s.author?.avatar} size="h-10 w-10 text-sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <PersonName person={s.author} onClose={onClose} />
                  <Link to={`/feed/${s.id}`} onClick={onClose} className="text-xs text-gray-500 hover:underline">
                    <time dateTime={s.createdAt}>{timeAgo(s.createdAt, t, date)}</time>
                  </Link>
                </div>
                {s.text && <p className="mt-0.5 line-clamp-3 whitespace-pre-line break-words text-sm text-gray-700">{s.text}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.ready && !list.error && <ListFooter sentinelRef={list.sentinelRef} more={list.more} hasMore={list.hasMore} loadMore={list.loadMore} t={t} />}
      {list.ready && !list.error && list.items.length > 0 && !list.hasMore && linkShares > 0 && (
        <p className="border-t border-gray-100 pt-3 text-center text-sm text-gray-500">{t("andLinkShares", { count: linkShares })}</p>
      )}
    </FeedModal>
  );
}
