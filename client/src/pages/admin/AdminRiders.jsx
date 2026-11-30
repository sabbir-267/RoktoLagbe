import { useState } from "react";
import toast from "react-hot-toast";
import { BadgeCheck, Ban, XCircle, AlertTriangle } from "lucide-react";
import { adminListRiders, adminReviewRider, RIDER_STATUSES, RIDER_STATUS_CHIP } from "../../services/riders";
import { parseError } from "../../utils/errors";
import { formatDate } from "../../utils/donors";
import useT from "../../i18n/useT";
import SelectField from "../../components/SelectField";
import Pagination from "../../components/Pagination";
import Spinner from "../../components/Spinner";
import SearchBox from "./SearchBox";
import usePagedList from "./usePagedList";

const STATUS_LABEL = { pending: "Waiting for review", approved: "Approved", rejected: "Rejected", suspended: "Suspended" };
const VEHICLE_LABEL = { motorbike: "Motorbike", car: "Car", cng: "CNG auto-rickshaw", rickshaw: "Rickshaw", bicycle: "Bicycle" };

// What an admin can do from each status
const ACTIONS = {
  pending: ["approved", "rejected"],
  approved: ["suspended"],
  rejected: ["approved"],
  suspended: ["approved"],
};
const ACTION = {
  approved: { label: "Approve", done: "approved", icon: BadgeCheck, btn: "border-green-600 bg-green-600 text-white hover:bg-green-700" },
  rejected: { label: "Reject", done: "rejected", icon: XCircle, btn: "border-red-200 text-red-600 hover:bg-red-50" },
  suspended: { label: "Suspend", done: "suspended", icon: Ban, btn: "border-gray-300 text-gray-700 hover:bg-gray-50" },
};
const CONFIRM_HINT = {
  approved: "They get the Rider portal and can switch on \"Available now\" to receive ride requests from donors.",
  rejected: "Their account is not affected. They can correct their details and re-apply.",
  suspended: "They go offline at once, their pending and active rides are cancelled, and they can no longer receive requests.",
};

const smallBtn =
  "inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50";

const isAvailableNow = (r) =>
  Boolean(r.isAvailable) && (!r.availableUntil || new Date(r.availableUntil).getTime() > Date.now());

export default function AdminRiders() {
  const { dist } = useT();
  const [filters, setFilters] = useState({ q: "", status: "pending", page: 1 });
  const [pending, setPending] = useState(null); // { id, status, note }
  const [busyId, setBusyId] = useState(null);

  const params = { page: filters.page, limit: 20 };
  for (const k of ["q", "status"]) if (filters[k]) params[k] = filters[k];
  const list = usePagedList(adminListRiders, "riders", params);

  const change = (patch) => {
    setFilters((f) => ({ ...f, ...patch, page: 1 }));
    setPending(null);
  };

  async function review(r) {
    const { status, note } = pending;
    setBusyId(r.id);
    try {
      const body = { status };
      if (note.trim()) body.reviewNote = note.trim();
      const data = await adminReviewRider(r.id, body);
      list.patchRow(r.id, {
        status,
        reviewNote: note.trim(),
        ...(status === "suspended" ? { isAvailable: false } : {}),
        ...(data?.rider || {}),
      });
      toast.success(`${r.user?.name || "Rider"} ${ACTION[status].done}`);
      setPending(null);
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_200px]">
        <SearchBox placeholder="Search name, phone, plate or district" onSearch={(q) => change({ q })} />
        <SelectField label="Status" value={filters.status} onChange={(e) => change({ status: e.target.value })}>
          {RIDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </SelectField>
      </div>

      {list.loading ? (
        <Spinner />
      ) : list.error && !list.stale ? (
        <p className="mt-6 text-sm text-red-600">{parseError(list.error).message}</p>
      ) : (
        <div className={list.stale ? "opacity-60 transition" : "transition"}>
          <p className="mt-4 text-sm text-gray-500">
            {list.total} rider{list.total === 1 ? "" : "s"}
          </p>
          <ul className="mt-2 space-y-3">
            {list.rows.map((r) => {
              const name = r.user?.name || "Unknown user";
              const open = pending?.id === r.id ? pending : null;
              const licensed = ["motorbike", "car", "cng"].includes(r.vehicleType);
              return (
                <li key={r.id} className="rounded-2xl bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-gray-800">{name}</h3>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${RIDER_STATUS_CHIP[r.status] || ""}`}>
                          {STATUS_LABEL[r.status] || r.status}
                        </span>
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-brand-blue">
                          {VEHICLE_LABEL[r.vehicleType] || r.vehicleType}
                        </span>
                        {r.status === "approved" && isAvailableNow(r) && (
                          <span className="rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                            Available now
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-gray-600">
                        {[r.area, dist(r.district)].filter(Boolean).join(", ")}
                        {" · "}within {r.serviceRadiusKm ?? 10} km · {r.seats ?? 1} seat{(r.seats ?? 1) === 1 ? "" : "s"}
                        {r.location ? " · base location set" : ""}
                      </p>
                      <p className="mt-1 text-xs text-gray-400">
                        {[r.user?.phone, r.user?.email].filter(Boolean).join(" · ") || "No contact details"}
                        {" · "}applied {formatDate(r.createdAt)}
                        {" · "}
                        {r.completedRides || 0} completed ride{r.completedRides === 1 ? "" : "s"}
                      </p>
                      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                        <span>
                          <span className="text-gray-500">Plate:</span>{" "}
                          <span className="font-semibold text-gray-800">{r.vehicleNumber || "—"}</span>
                        </span>
                        <span>
                          <span className="text-gray-500">Licence:</span>{" "}
                          <span className="font-semibold text-gray-800">{r.licenseNo || "—"}</span>
                        </span>
                        {licensed && r.status === "pending" && (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                            <AlertTriangle size={14} /> Check the licence and registration before approving
                          </span>
                        )}
                      </p>
                      {r.reviewNote && (
                        <p className="mt-2 text-xs text-gray-500">
                          <span className="font-semibold">Review note:</span> {r.reviewNote}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(ACTIONS[r.status] || []).map((s) => {
                        const a = ACTION[s];
                        const Icon = a.icon;
                        return (
                          <button
                            key={s}
                            type="button"
                            disabled={busyId === r.id}
                            aria-expanded={open?.status === s}
                            onClick={() =>
                              setPending((p) => (p?.id === r.id && p.status === s ? null : { id: r.id, status: s, note: "" }))
                            }
                            className={`${smallBtn} ${a.btn}`}
                          >
                            <Icon size={14} /> {a.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {open && (
                    <div className="mt-5 border-t border-gray-100 pt-5">
                      <p className="text-sm font-semibold text-gray-800">
                        {ACTION[open.status].label} {name}?
                      </p>
                      <p className="mt-1 text-xs text-gray-500">{CONFIRM_HINT[open.status]}</p>
                      <label className="mt-3 block max-w-xl">
                        <span className="text-sm font-medium text-gray-700">Note to the applicant (optional)</span>
                        <textarea
                          value={open.note}
                          maxLength={300}
                          rows={2}
                          onChange={(e) => setPending((p) => ({ ...p, note: e.target.value }))}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
                        />
                        <span className="mt-1 block text-xs text-gray-400">{open.note.length}/300 · shown to the applicant</span>
                      </label>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => review(r)}
                          className={`${smallBtn} ${ACTION[open.status].btn}`}
                        >
                          {busyId === r.id ? "Saving..." : `Confirm ${ACTION[open.status].label.toLowerCase()}`}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => setPending(null)}
                          className={`${smallBtn} border-gray-300 text-gray-600 hover:bg-gray-50`}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {list.rows.length === 0 && (
            <p className="mt-4 rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">No riders match these filters.</p>
          )}
          <Pagination
            page={filters.page}
            pages={list.pages}
            onChange={(p) => {
              setFilters((f) => ({ ...f, page: p }));
              setPending(null);
            }}
          />
        </div>
      )}
    </section>
  );
}
