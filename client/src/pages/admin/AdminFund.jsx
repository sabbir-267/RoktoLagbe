import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { CheckCircle2, XCircle, RotateCcw, Phone, Mail, User } from "lucide-react";
import { listFundDonations, reviewFundDonation } from "../../services/fund";
import { parseError } from "../../utils/errors";
import { formatDate } from "../../utils/donors";
import SelectField from "../../components/SelectField";
import Pagination from "../../components/Pagination";
import Spinner from "../../components/Spinner";
import SearchBox from "./SearchBox";
import usePagedList from "./usePagedList";

const METHOD = { bkash: "bKash", nagad: "Nagad", rocket: "Rocket", bank: "Bank transfer", online: "Online" };
const PURPOSE = {
  where_needed: "Where needed most", thalassemia: "Thalassemia children", blood_camps: "Blood camps",
  emergency: "Emergency help", awareness: "Awareness", platform: "Development & maintenance", hosting: "Server & hosting",
};
const STATUS = {
  pending: ["Waiting to check", "bg-amber-50 text-amber-800"],
  confirmed: ["Confirmed", "bg-green-50 text-green-700"],
  rejected: ["Not found", "bg-gray-100 text-gray-600"],
};
const taka = (v) => `৳${Number(v).toLocaleString("en-IN")}`;

// Lifeline Fund gifts people have reported. Check each transaction in the bKash/Nagad/Rocket/bank
// account, then confirm it (it then counts in the public total) or mark it as not found.
export default function AdminFund({ onPendingChange }) {
  const [filters, setFilters] = useState({ q: "", status: "pending", page: 1 });
  const params = { page: filters.page };
  if (filters.q) params.q = filters.q;
  if (filters.status) params.status = filters.status;
  const [totals, setTotals] = useState(null);
  const fetcher = useCallback(
    async (p) => {
      const d = await listFundDonations(p);
      onPendingChange?.(d.pendingCount);
      setTotals(d.totals);
      return d;
    },
    [onPendingChange]
  );
  const list = usePagedList(fetcher, "donations", params);
  const change = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));

  return (
    <section>
      {/* Money is shown to admins only; the public page shows names and pictures, never amounts */}
      {totals && (
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          {[
            ["Raised (confirmed)", totals.raised, "text-green-700"],
            ["Confirmed this month", totals.thisMonth, "text-brand-blue"],
            ["Waiting to be checked", totals.waiting, "text-amber-700"],
          ].map(([label, v, tone]) => (
            <div key={label} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-sm text-gray-500">{label}</p>
              <p className={`mt-1 text-2xl font-extrabold ${tone}`}>{taka(v)}</p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
        <SearchBox placeholder="Reference, transaction ID, name, phone or sender number" onSearch={(q) => change({ q })} />
        <SelectField label="Status" value={filters.status} onChange={(e) => change({ status: e.target.value })}>
          <option value="pending">Waiting to check</option>
          <option value="confirmed">Confirmed</option>
          <option value="rejected">Not found</option>
          <option value="">All</option>
        </SelectField>
      </div>

      {list.loading ? (
        <Spinner />
      ) : list.error && !list.stale ? (
        <p className="mt-6 text-sm text-red-600">{parseError(list.error).message}</p>
      ) : (
        <div className={list.stale ? "opacity-60 transition" : "transition"}>
          <p className="mt-4 text-sm text-gray-500">
            {list.total} gift{list.total === 1 ? "" : "s"}
          </p>
          <ul className="mt-2 space-y-3">
            {list.rows.map((d) => (
              <GiftCard key={`${d.id}-${d.status}`} gift={d} onSaved={() => list.reload()} />
            ))}
          </ul>
          {list.rows.length === 0 && (
            <p className="mt-2 rounded-2xl bg-white p-8 text-center text-gray-500 shadow-sm">Nothing matches these filters.</p>
          )}
          <Pagination page={filters.page} pages={list.pages} onChange={(p) => setFilters((f) => ({ ...f, page: p }))} />
        </div>
      )}
    </section>
  );
}

function GiftCard({ gift: d, onSaved }) {
  const [note, setNote] = useState(d.adminNote || "");
  const [busy, setBusy] = useState(false);

  const review = async (status) => {
    setBusy(true);
    try {
      await reviewFundDonation(d.id, { status, ...(note.trim() !== (d.adminNote || "") && { adminNote: note.trim() }) });
      toast.success(
        status === "confirmed"
          ? `${taka(d.amount)} confirmed${d.donor ? ". The donor was thanked." : ""}`
          : status === "rejected" ? "Marked as not found" : "Moved back to waiting"
      );
      onSaved();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xl font-extrabold text-gray-900">{taka(d.amount)}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[d.status][1]}`}>{STATUS[d.status][0]}</span>
        <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600">{PURPOSE[d.purpose]}</span>
        {d.anonymous && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600">Anonymous</span>}
        <span className="ml-auto font-mono text-xs text-gray-400">{d.reference}</span>
      </div>

      <div className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <p>
          <span className="text-gray-500">Sent with </span>
          <span className="font-semibold text-gray-800">{METHOD[d.method]}</span>
          {d.senderAccount && <span className="text-gray-500"> from {d.senderAccount}</span>}
        </p>
        <p>
          <span className="text-gray-500">Transaction ID </span>
          <span className="font-mono font-semibold text-brand-blue">{d.transactionId}</span>
        </p>
        <p className="flex items-center gap-1.5 text-gray-700">
          <User size={14} className="text-gray-400" /> {d.name}
          {d.donor ? <span className="text-xs text-gray-400">(member)</span> : <span className="text-xs text-gray-400">(guest)</span>}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 text-gray-700">
          {d.phone && (
            <a href={`tel:${d.phone}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
              <Phone size={14} className="text-gray-400" /> {d.phone}
            </a>
          )}
          {d.email && (
            <a href={`mailto:${d.email}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
              <Mail size={14} className="text-gray-400" /> {d.email}
            </a>
          )}
        </p>
        <p className="text-gray-500">Reported {formatDate(d.createdAt)}</p>
        {d.reviewedBy && (
          <p className="text-gray-500">
            {d.status === "confirmed" ? "Confirmed" : "Checked"} by {d.reviewedBy} on {formatDate(d.reviewedAt)}
          </p>
        )}
      </div>
      {d.message && <p className="mt-2 rounded-lg bg-gray-50 px-3 py-2 text-sm italic text-gray-600">“{d.message}”</p>}

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1">
          <span className="text-xs font-medium text-gray-500">Note to the donor (sent if not found)</span>
          <input
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. No bKash payment with this ID"
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
          />
        </label>
        {d.status !== "confirmed" && (
          <button type="button" disabled={busy} onClick={() => review("confirmed")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60">
            <CheckCircle2 size={16} /> Confirm received
          </button>
        )}
        {d.status !== "rejected" && (
          <button type="button" disabled={busy} onClick={() => review("rejected")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60">
            <XCircle size={16} /> Not found
          </button>
        )}
        {d.status !== "pending" && (
          <button type="button" disabled={busy} onClick={() => review("pending")}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-gray-500 transition hover:bg-gray-50 disabled:opacity-60">
            <RotateCcw size={15} /> Undo
          </button>
        )}
      </div>
    </li>
  );
}
