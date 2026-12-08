import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Users, UserPlus, Search, Pencil, Trash2, HeartHandshake, History, Lock, MapPin } from "lucide-react";
import { listBankDonors, addBankDonor, updateBankDonor, removeBankDonor } from "../../services/banks";
import { parseError } from "../../utils/errors";
import { PHONE_RE, cleanPhone } from "../../utils/phone";
import { formatDate } from "../../utils/donors";
import { BLOOD_GROUPS } from "../../data/bangladesh";
import FormField from "../FormField";
import SelectField from "../SelectField";
import Spinner from "../Spinner";
import Pagination from "../Pagination";
import RecordBankDonationForm from "./RecordBankDonationForm";
import BankDonationRecords from "./BankDonationRecords";

const emptyDonor = { name: "", bloodGroup: "", phone: "", address: "" };

function validateDonor(f) {
  const errs = {};
  if (f.name.trim().length < 2) errs.name = "Enter the donor's name";
  if (!f.bloodGroup) errs.bloodGroup = "Choose a blood group";
  if (!PHONE_RE.test(cleanPhone(f.phone))) errs.phone = "Enter a valid mobile number (01XXXXXXXXX)";
  if (f.address.trim().length > 200) errs.address = "Keep the address under 200 characters";
  return errs;
}

// Add or edit a donor in the bank's list
function DonorForm({ initial = emptyDonor, submitLabel, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const errs = validateDonor(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      await onSubmit({
        name: form.name.trim(),
        bloodGroup: form.bloodGroup,
        phone: cleanPhone(form.phone),
        address: form.address.trim(),
      });
      setForm(initial);
    } catch {
      /* the caller shows the error */
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-[2fr_1fr_1.5fr] sm:items-start">
      <FormField
        label="Name"
        value={form.name}
        maxLength={80}
        error={errors.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <SelectField
        label="Blood group"
        value={form.bloodGroup}
        error={errors.bloodGroup}
        onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
      >
        <option value="">Choose</option>
        {BLOOD_GROUPS.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
      </SelectField>
      <FormField
        label="Phone number"
        type="tel"
        inputMode="tel"
        placeholder="01XXXXXXXXX"
        value={form.phone}
        error={errors.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
      />
      <div className="sm:col-span-3">
        <FormField
          label="Present address (optional)"
          placeholder="e.g. House 12, Road 5, Mirpur, Dhaka"
          value={form.address}
          maxLength={200}
          error={errors.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
      </div>
      <div className="flex gap-2 sm:col-span-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-red px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-60"
        >
          {saving ? "Saving…" : submitLabel}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

// The bank's own donor list (name, blood group, phone). Only this bank's staff can see it.
export default function BankDonors({ bankId, bankName, onStockChanged }) {
  const [filters, setFilters] = useState({ q: "", bloodGroup: "" });
  const [query, setQuery] = useState({ q: "", bloodGroup: "" });
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [res, setRes] = useState({ status: "loading", donors: [], pages: 1, total: 0, error: null });
  // open panel for one donor: { id, mode: "record" | "history" | "edit" }
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const params = { page, limit: 20 };
    if (query.q) params.q = query.q;
    if (query.bloodGroup) params.bloodGroup = query.bloodGroup;
    listBankDonors(bankId, params)
      .then((d) => !cancelled && setRes({ status: "ready", donors: d.donors || [], pages: d.pages || 1, total: d.total || 0, error: null }))
      .catch((err) => !cancelled && setRes({ status: "error", donors: [], pages: 1, total: 0, error: err }));
    return () => {
      cancelled = true;
    };
  }, [bankId, page, query, reload]);

  // Search as you type, after a short pause
  useEffect(() => {
    const t = setTimeout(() => {
      const next = { q: filters.q.trim(), bloodGroup: filters.bloodGroup };
      if (next.q === query.q && next.bloodGroup === query.bloodGroup) return;
      setPage(1);
      setQuery(next);
    }, 300);
    return () => clearTimeout(t);
  }, [filters, query]);

  const refresh = () => setReload((k) => k + 1);
  const toggle = (id, mode) => setOpen((o) => (o?.id === id && o.mode === mode ? null : { id, mode }));

  const add = async (payload) => {
    try {
      await addBankDonor(bankId, payload);
      toast.success(`${payload.name} added to your donors`);
      refresh();
    } catch (err) {
      toast.error(parseError(err).message);
      throw err;
    }
  };

  const save = async (donor, payload) => {
    try {
      await updateBankDonor(bankId, donor.id, payload);
      toast.success("Donor updated");
      setOpen(null);
      refresh();
    } catch (err) {
      toast.error(parseError(err).message);
      throw err;
    }
  };

  const remove = async (donor) => {
    const extra = donor.recordedDonations
      ? ` Their ${donor.recordedDonations} donation record${donor.recordedDonations === 1 ? "" : "s"} will be deleted too.`
      : "";
    if (!window.confirm(`Remove ${donor.name} from your donor list?${extra}`)) return;
    try {
      await removeBankDonor(bankId, donor.id);
      toast.success("Donor removed");
      setOpen(null);
      refresh();
    } catch (err) {
      toast.error(parseError(err).message);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 text-brand-blue">
          <UserPlus size={20} />
          <h2 className="font-semibold">Add a donor</h2>
        </div>
        <p className="mt-1 mb-4 flex items-center gap-1.5 text-sm text-gray-500">
          <Lock size={14} className="shrink-0" /> Your donor list is private. Only your blood bank's staff can see it;
          everyone else only sees your stock.
        </p>
        <DonorForm submitLabel="Add donor" onSubmit={add} />
      </section>

      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-brand-blue">
            <Users size={20} />
            <h2 className="font-semibold">Your donors{res.status === "ready" ? ` (${res.total})` : ""}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                placeholder="Search name or phone"
                value={filters.q}
                onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                className="w-56 rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
              />
            </div>
            <select
              value={filters.bloodGroup}
              onChange={(e) => setFilters({ ...filters, bloodGroup: e.target.value })}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
              aria-label="Blood group"
            >
              <option value="">All groups</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        </div>

        {res.status === "loading" && <Spinner className="py-6" />}
        {res.status === "error" && <p className="mt-4 text-sm text-red-600">{parseError(res.error).message}</p>}
        {res.status === "ready" && res.donors.length === 0 && (
          <p className="mt-4 text-sm text-gray-500">
            {query.q || query.bloodGroup ? "No donors match your search." : "No donors yet. Add your first donor above."}
          </p>
        )}

        {res.status === "ready" && res.donors.length > 0 && (
          <ul className="mt-4 divide-y divide-gray-100">
            {res.donors.map((d) => {
              const panel = open?.id === d.id ? open.mode : null;
              return (
                <li key={d.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="w-12 text-center text-xl font-extrabold text-brand-red">{d.bloodGroup}</span>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-semibold text-gray-800">{d.name}</p>
                      <p className="text-gray-500">
                        <a href={`tel:${d.phone}`} className="hover:text-brand-blue">
                          {d.phone}
                        </a>
                        {" · "}
                        {d.totalDonations
                          ? `${d.totalDonations} donation${d.totalDonations === 1 ? "" : "s"}${
                              d.lastDonatedAt ? `, last ${formatDate(d.lastDonatedAt)}` : ""
                            }`
                          : "No donations recorded"}
                      </p>
                      {d.address && (
                        <p className="flex items-start gap-1 text-gray-500">
                          <MapPin size={13} className="mt-0.5 shrink-0" /> <span>{d.address}</span>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => toggle(d.id, "record")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          panel === "record" ? "bg-brand-red text-white" : "bg-red-50 text-brand-red hover:bg-red-100"
                        }`}
                      >
                        <HeartHandshake size={14} /> Record donation
                      </button>
                      <button
                        type="button"
                        onClick={() => toggle(d.id, "history")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          panel === "history" ? "bg-brand-blue text-white" : "text-gray-600 hover:bg-gray-100"
                        }`}
                      >
                        <History size={14} /> History
                      </button>
                      <button
                        type="button"
                        onClick={() => toggle(d.id, "edit")}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-brand-blue"
                        aria-label="Edit donor"
                        title="Edit donor"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(d)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                        aria-label="Remove donor"
                        title="Remove donor"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {panel === "record" && (
                    <div className="mt-3">
                      <RecordBankDonationForm
                        bankId={bankId}
                        bankName={bankName}
                        donor={d}
                        onCancel={() => setOpen(null)}
                        onDone={() => {
                          setOpen({ id: d.id, mode: "history" });
                          refresh();
                          onStockChanged?.();
                        }}
                      />
                    </div>
                  )}
                  {panel === "history" && (
                    <div className="mt-3 rounded-xl border border-gray-200 px-4 py-2">
                      <BankDonationRecords
                        bankId={bankId}
                        donorId={d.id}
                        compact
                        onChanged={() => {
                          refresh();
                          onStockChanged?.();
                        }}
                      />
                    </div>
                  )}
                  {panel === "edit" && (
                    <div className="mt-3 rounded-xl border border-gray-200 p-4">
                      <DonorForm
                        initial={{ name: d.name, bloodGroup: d.bloodGroup, phone: d.phone, address: d.address || "" }}
                        submitLabel="Save"
                        onSubmit={(payload) => save(d, payload)}
                        onCancel={() => setOpen(null)}
                      />
                      <p className="mt-2 text-xs text-gray-400">
                        Past donation records keep the name and blood group they were recorded with.
                      </p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {res.status === "ready" && <Pagination page={page} pages={res.pages} onChange={setPage} />}
      </section>
    </div>
  );
}
