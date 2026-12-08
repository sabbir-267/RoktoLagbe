import { useState } from "react";
import toast from "react-hot-toast";
import { Camera, X } from "lucide-react";
import { recordBankDonorDonation, uploadBankDonationPhoto } from "../../services/banks";
import { parseError } from "../../utils/errors";
import { todayInput, ordinal } from "../../utils/donors";
import { resizePostImage } from "../../utils/imageResize";
import FormField from "../FormField";

// Whole blood keeps 35 days, so an older donation (past history) can't go into stock
const STOCK_DAYS = 35;
const daysAgo = (ymd) => Math.floor((Date.now() - new Date(`${ymd}T00:00:00`).getTime()) / 86400000);

const PHOTO_ERRORS = {
  notImage: "Choose a picture (JPG, PNG or WebP).",
  tooBig: "That picture is too large (max 15 MB).",
  cantRead: "This picture can't be opened here. Try a JPG or PNG.",
};

// Record a donation for one donor from this bank's own list.
// Name and blood group come from the list; staff add the date, place and an optional picture.
export default function RecordBankDonationForm({ bankId, bankName, donor, onDone, onCancel }) {
  const [form, setForm] = useState({ donatedAt: todayInput(), place: bankName || "", addToStock: true, donorNumber: "" });
  const [photo, setPhoto] = useState(null); // { blob, url }
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const tooOld = Boolean(form.donatedAt) && daysAgo(form.donatedAt) >= STOCK_DAYS;

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const blob = await resizePostImage(file);
      if (photo) URL.revokeObjectURL(photo.url);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      toast.error(PHOTO_ERRORS[err.message] || PHOTO_ERRORS.cantRead);
    }
  };

  const clearPhoto = () => {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.donatedAt) errs.donatedAt = "Enter the date of donation";
    else if (form.donatedAt > todayInput()) errs.donatedAt = "The date can't be in the future";
    if (!form.place.trim()) errs.place = "Enter where the donation took place";
    const num = form.donorNumber.trim();
    if (num && !(/^\d+$/.test(num) && +num >= 1 && +num <= 1000)) errs.donorNumber = "Enter a whole number from 1 to 1000";
    setErrors(errs);
    if (Object.keys(errs).length) return;

    setSaving(true);
    try {
      const { record } = await recordBankDonorDonation(bankId, {
        donor: donor.id,
        donatedAt: form.donatedAt,
        place: form.place.trim(),
        addToStock: form.addToStock && !tooOld,
        ...(form.donorNumber.trim() && { donorNumber: Number(form.donorNumber) }),
      });
      if (photo) {
        try {
          await uploadBankDonationPhoto(bankId, record.id, photo.blob);
        } catch (err) {
          toast.error(`Donation saved, but the picture didn't upload: ${parseError(err).message}`);
        }
      }
      toast.success(
        record.number
          ? `Recorded: the bank's ${ordinal(record.number)} donation (${donor.name}'s ${ordinal(record.donorNumber)})`
          : `Donation recorded for ${donor.name}`
      );
      clearPhoto();
      onDone?.(record);
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="rounded-xl border border-brand-red/20 bg-red-50/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-2xl font-extrabold text-brand-red">{donor.bloodGroup}</span>
          <div>
            <p className="font-semibold text-gray-800">Record a donation: {donor.name}</p>
            <p className="text-xs text-gray-500">{donor.phone}</p>
          </div>
        </div>
        <button type="button" onClick={onCancel} className="rounded p-1 text-gray-400 hover:text-gray-700" aria-label="Close">
          <X size={18} />
        </button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <FormField
          label="Date of donation"
          type="date"
          max={todayInput()}
          value={form.donatedAt}
          error={errors.donatedAt}
          onChange={(e) => setForm({ ...form, donatedAt: e.target.value })}
        />
        <FormField
          label="Place of donation"
          value={form.place}
          maxLength={160}
          error={errors.place}
          hint="e.g. your bank, a hospital or a camp"
          onChange={(e) => setForm({ ...form, place: e.target.value })}
        />
        <FormField
          label={`${donor.name.split(" ")[0]}'s donation number (optional)`}
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          placeholder={`Automatic: ${ordinal(donor.totalDonations + 1)}`}
          value={form.donorNumber}
          error={errors.donorNumber}
          hint="Know it from your records? e.g. 43 if this is their 43rd donation. Later ones continue from it."
          onChange={(e) => setForm({ ...form, donorNumber: e.target.value })}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4">
        {photo ? (
          <div className="flex items-center gap-2">
            <img src={photo.url} alt="Selected" className="h-14 w-14 rounded-lg object-cover ring-1 ring-gray-200" />
            <button type="button" onClick={clearPhoto} className="text-sm font-medium text-gray-500 hover:text-red-600">
              Remove picture
            </button>
          </div>
        ) : (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50">
            <Camera size={16} /> Add picture (optional)
            <input type="file" accept="image/*" className="sr-only" onChange={pickPhoto} />
          </label>
        )}
        <label className={`inline-flex items-center gap-2 text-sm ${tooOld ? "text-gray-400" : "text-gray-700"}`}>
          <input
            type="checkbox"
            disabled={tooOld}
            checked={form.addToStock && !tooOld}
            onChange={(e) => setForm({ ...form, addToStock: e.target.checked })}
            className="h-4 w-4 rounded border-gray-300 text-brand-red focus:ring-brand-red"
          />
          {tooOld
            ? `Not added to stock (blood older than ${STOCK_DAYS} days has expired)`
            : `Add 1 unit of ${donor.bloodGroup} whole blood to stock`}
        </label>
      </div>

      <div className="mt-4 flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-brand-red px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save donation"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
