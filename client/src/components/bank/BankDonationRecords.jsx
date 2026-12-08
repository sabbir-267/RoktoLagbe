import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { HeartHandshake, Trash2, Camera, MapPin, Pencil } from "lucide-react";
import {
  listBankDonorDonations, removeBankDonorDonation, uploadBankDonationPhoto, removeBankDonationPhoto,
  updateBankDonorDonation,
} from "../../services/banks";
import { parseError } from "../../utils/errors";
import { formatDate, ordinal, toDateInput, todayInput } from "../../utils/donors";
import { resizePostImage } from "../../utils/imageResize";
import Spinner from "../Spinner";
import Pagination from "../Pagination";
import DonationPhoto from "./DonationPhoto";
import FormField from "../FormField";

// Correct a past record's date, place or numbers
function EditRecord({ bankId, record, onSaved, onCancel }) {
  const [form, setForm] = useState({
    donatedAt: toDateInput(record.donatedAt),
    place: record.place,
    donorNumber: String(record.donorNumber || ""),
    number: String(record.number || ""),
  });
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.donatedAt || form.donatedAt > todayInput()) return toast.error("Enter a date that isn't in the future");
    if (!form.place.trim()) return toast.error("Enter where the donation took place");
    const num = form.donorNumber.trim();
    if (num && !(/^\d+$/.test(num) && +num >= 1 && +num <= 1000)) {
      return toast.error("The donation number must be a whole number from 1 to 1000");
    }
    const serial = form.number.trim();
    if (serial && !(/^\d+$/.test(serial) && +serial >= 1 && +serial <= 1000000)) {
      return toast.error("The serial number must be a whole number of 1 or more");
    }
    setSaving(true);
    try {
      const changes = { donatedAt: form.donatedAt, place: form.place.trim() };
      // Only send the number when staff changed it, so a date change keeps the automatic numbering
      if (num && +num !== record.donorNumber) changes.donorNumber = +num;
      if (serial && +serial !== record.number) changes.number = +serial;
      await updateBankDonorDonation(bankId, record.id, changes);
      toast.success("Record updated");
      onSaved();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="mt-3 w-full rounded-xl border border-gray-200 bg-gray-50 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="Serial number (#)"
          type="number"
          inputMode="numeric"
          min={1}
          value={form.number}
          onChange={(e) => setForm({ ...form, number: e.target.value })}
          hint="The bank's donation number. Later records continue from it."
        />
        <FormField
          label="Date of donation"
          type="date"
          max={todayInput()}
          value={form.donatedAt}
          onChange={(e) => setForm({ ...form, donatedAt: e.target.value })}
        />
        <FormField
          label="Place of donation"
          value={form.place}
          maxLength={160}
          onChange={(e) => setForm({ ...form, place: e.target.value })}
        />
        <FormField
          label={`${record.name.split(" ")[0]}'s donation number`}
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          value={form.donorNumber}
          onChange={(e) => setForm({ ...form, donorNumber: e.target.value })}
        />
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-brand-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// Donation records of this bank's own donors: name, blood group, date, place and an optional picture.
// Pass donorId to show one donor's history only.
export default function BankDonationRecords({ bankId, donorId, refreshKey = 0, onChanged, compact = false }) {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [res, setRes] = useState({ status: "loading", records: [], pages: 1, total: 0, error: null });
  const [busy, setBusy] = useState(null);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    let cancelled = false;
    listBankDonorDonations(bankId, { page, limit: compact ? 10 : 20, ...(donorId && { donor: donorId }) })
      .then((d) =>
        !cancelled &&
        setRes({ status: "ready", records: d.records || [], pages: d.pages || 1, total: d.total || 0, bankTotal: d.bankTotal || 0, error: null })
      )
      .catch((err) => !cancelled && setRes({ status: "error", records: [], pages: 1, total: 0, bankTotal: 0, error: err }));
    return () => {
      cancelled = true;
    };
  }, [bankId, donorId, page, refreshKey, reload, compact]);

  const changed = () => {
    setReload((k) => k + 1);
    onChanged?.();
  };

  const remove = async (r) => {
    if (!window.confirm(`Delete the donation of ${r.name} on ${formatDate(r.donatedAt)}?`)) return;
    setBusy(r.id);
    try {
      const out = await removeBankDonorDonation(bankId, r.id);
      toast.success(out.stockRemoved ? "Record deleted and its stock unit removed" : "Record deleted");
      changed();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const addPhoto = async (r, e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(r.id);
    try {
      await uploadBankDonationPhoto(bankId, r.id, await resizePostImage(file));
      toast.success("Picture added");
      changed();
    } catch (err) {
      toast.error(err.message === "notImage" ? "Choose a picture (JPG, PNG or WebP)." : parseError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const dropPhoto = async (r) => {
    if (!window.confirm("Remove this picture?")) return;
    setBusy(r.id);
    try {
      await removeBankDonationPhoto(bankId, r.id);
      changed();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(null);
    }
  };

  if (res.status === "loading") return <Spinner className="py-6" />;
  if (res.status === "error") return <p className="mt-4 text-sm text-red-600">{parseError(res.error).message}</p>;
  if (res.records.length === 0) {
    return (
      <p className={`text-sm text-gray-500 ${compact ? "" : "mt-3"}`}>
        {donorId ? "No donations recorded for this donor yet." : "No donations recorded yet. Record one from the Donors tab."}
      </p>
    );
  }

  return (
    <div>
      {!compact && (
        <p className="mb-1 text-sm font-semibold text-gray-700">
          {res.bankTotal} donation{res.bankTotal === 1 ? "" : "s"} in total
        </p>
      )}
      <ul className="divide-y divide-gray-100">
        {res.records.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
            {r.hasPhoto ? (
              <DonationPhoto bankId={bankId} recordId={r.id} version={reload} />
            ) : (
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-red-50 text-brand-red">
                <HeartHandshake size={20} />
              </span>
            )}
            <div className="min-w-[10rem] flex-1 text-sm">
              <p className="font-semibold text-gray-800">
                <span className="mr-1.5 rounded bg-brand-blue/10 px-1.5 py-0.5 text-xs font-bold text-brand-blue" title="The bank's donation number">
                  #{r.number}
                </span>
                {r.name} <span className="ml-1 font-bold text-brand-red">{r.bloodGroup}</span>
              </p>
              <p className="text-xs text-gray-500">
                Bank's {ordinal(r.number)} donation · {r.name.split(" ")[0]}'s {ordinal(r.donorNumber)}
              </p>
              <p className="text-gray-600">{formatDate(r.donatedAt)}</p>
              <p className="flex items-center gap-1 text-gray-500">
                <MapPin size={13} className="shrink-0" /> <span className="truncate">{r.place}</span>
              </p>
            </div>
            <div className="flex w-full items-center justify-end gap-1 sm:w-auto">
              {r.hasPhoto ? (
                <button
                  type="button"
                  disabled={busy === r.id}
                  onClick={() => dropPhoto(r)}
                  className="rounded-lg px-2 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-100 disabled:opacity-50"
                >
                  Remove picture
                </button>
              ) : (
                <label
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 ${
                    busy === r.id ? "pointer-events-none opacity-50" : ""
                  }`}
                >
                  <Camera size={14} /> Add picture
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => addPhoto(r, e)} />
                </label>
              )}
              <button
                type="button"
                onClick={() => setEditing(editing === r.id ? null : r.id)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-brand-blue"
                aria-label="Edit record"
                title="Edit date or place"
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                disabled={busy === r.id}
                onClick={() => remove(r)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                aria-label="Delete record"
                title="Delete record"
              >
                <Trash2 size={16} />
              </button>
            </div>
            {editing === r.id && (
              <EditRecord
                bankId={bankId}
                record={r}
                onCancel={() => setEditing(null)}
                onSaved={() => {
                  setEditing(null);
                  changed();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <Pagination page={page} pages={res.pages} onChange={setPage} />
    </div>
  );
}
