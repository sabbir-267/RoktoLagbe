import { useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Eye, EyeOff, Trash2, Flag, ExternalLink, Repeat2 } from "lucide-react";
import { adminListPosts, adminSetPostHidden, deletePost } from "../../services/posts";
import { parseError } from "../../utils/errors";
import { formatDate } from "../../utils/donors";
import { postImageSrc } from "../../utils/posts";
import UserAvatar from "../../components/UserAvatar";
import SelectField from "../../components/SelectField";
import Pagination from "../../components/Pagination";
import Spinner from "../../components/Spinner";
import usePagedList from "./usePagedList";

const KIND_LABEL = { experience: "Donation story", thanks: "Thank you", awareness: "Awareness", question: "Question" };
const REASON_LABEL = {
  spam: "Spam or advertising",
  abuse: "Abusive or hateful",
  false_info: "False information",
  selling_blood: "Selling or buying blood",
  other: "Other",
};

const smallBtn =
  "inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50";

// Feed moderation: reported and hidden posts, hide/unhide and delete
export default function AdminPosts() {
  const [filters, setFilters] = useState({ status: "reported", page: 1 });
  const [busyId, setBusyId] = useState(null);
  const list = usePagedList(adminListPosts, "posts", filters);

  async function setHidden(p, hidden) {
    setBusyId(p.id);
    try {
      const data = await adminSetPostHidden(p.id, hidden);
      list.patchRow(p.id, { hidden: data?.post?.hidden ?? hidden });
      toast.success(hidden ? "Post hidden. The author was notified." : "Post visible again");
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(p) {
    if (!window.confirm(`Delete this post by ${p.author?.name || "this user"}? Its comments and reactions are deleted too.`)) return;
    setBusyId(p.id);
    try {
      await deletePost(p.id);
      toast.success("Post deleted");
      list.reload();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="grid gap-3 sm:grid-cols-[220px]">
        <SelectField
          label="Show"
          value={filters.status}
          onChange={(e) => setFilters({ status: e.target.value, page: 1 })}
        >
          <option value="reported">Reported</option>
          <option value="hidden">Hidden</option>
          <option value="all">All posts</option>
        </SelectField>
      </div>

      {list.loading ? (
        <Spinner />
      ) : list.error && !list.stale ? (
        <p className="mt-6 text-sm text-red-600">{parseError(list.error).message}</p>
      ) : (
        <div className={list.stale ? "opacity-60 transition" : "transition"}>
          <p className="mt-4 text-sm text-gray-500">
            {list.total} post{list.total === 1 ? "" : "s"}
          </p>
          <ul className="mt-2 space-y-3">
            {list.rows.map((p) => {
              const img = postImageSrc(p.image);
              const reports = p.reports || [];
              return (
                <li key={p.id} className="rounded-2xl bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <UserAvatar name={p.author?.name} src={p.author?.avatar} size="h-10 w-10 text-sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-gray-800">{p.author?.name || "Unknown user"}</h3>
                          {p.kind && (
                            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-brand-blue">
                              {KIND_LABEL[p.kind] || p.kind}
                            </span>
                          )}
                          {p.hidden && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                              <EyeOff size={12} /> Hidden
                            </span>
                          )}
                          {(p.reportCount || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-brand-red">
                              <Flag size={12} /> {p.reportCount} report{p.reportCount === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-gray-400">
                          Posted {formatDate(p.createdAt)}
                          {p.editedAt ? " · edited" : ""} · {p.reactionTotal || 0} reactions · {p.commentCount || 0} comments ·{" "}
                          {p.shareCount || 0} shares
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Link to={`/feed/${p.id}`} className={`${smallBtn} border-gray-300 text-gray-700 hover:bg-gray-50`}>
                        <ExternalLink size={14} /> Open
                      </Link>
                      {p.hidden ? (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => setHidden(p, false)}
                          className={`${smallBtn} border-green-600 bg-green-600 text-white hover:bg-green-700`}
                        >
                          <Eye size={14} /> Unhide
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => setHidden(p, true)}
                          className={`${smallBtn} border-amber-500 bg-amber-500 text-white hover:bg-amber-600`}
                        >
                          <EyeOff size={14} /> Hide
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        onClick={() => remove(p)}
                        className={`${smallBtn} border-red-200 text-red-600 hover:bg-red-50`}
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  </div>

                  {p.text && <p className="mt-3 line-clamp-6 whitespace-pre-line break-words text-sm text-gray-700">{p.text}</p>}
                  {p.sharedPost && (
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-500">
                      <Repeat2 size={14} />
                      {p.sharedPost.unavailable ? (
                        "Shares a post that was deleted"
                      ) : (
                        <>
                          Shares a post by {p.sharedPost.author?.name || "someone"}:{" "}
                          <span className="line-clamp-1 italic">{p.sharedPost.text}</span>
                        </>
                      )}
                    </p>
                  )}
                  {img && (
                    <a href={img} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block">
                      <img src={img} alt="Post photo" loading="lazy" className="h-32 max-w-full rounded-lg bg-gray-100 object-cover" />
                    </a>
                  )}

                  {reports.length > 0 && (
                    <div className="mt-4 border-t border-gray-100 pt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Reports</p>
                      <ul className="mt-2 space-y-1.5">
                        {reports.map((r, i) => (
                          <li key={`${r.createdAt}-${i}`} className="text-sm text-gray-700">
                            <span className="font-semibold">{REASON_LABEL[r.reason] || r.reason}</span>
                            {r.note && <span className="whitespace-pre-line"> — {r.note}</span>}
                            <span className="text-xs text-gray-400">
                              {" "}
                              · {r.reporter?.name || "A user"} · {formatDate(r.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {list.rows.length === 0 && (
            <p className="mt-4 rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">
              {filters.status === "reported"
                ? "No reported posts. All clear."
                : filters.status === "hidden"
                  ? "No hidden posts."
                  : "No posts yet."}
            </p>
          )}
          <Pagination page={filters.page} pages={list.pages} onChange={(page) => setFilters((f) => ({ ...f, page }))} />
        </div>
      )}
    </section>
  );
}
