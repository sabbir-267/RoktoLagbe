import { useState } from "react";
import toast from "react-hot-toast";
import { Car, Copy, Phone, Clock, MapPin, User, StickyNote, Info } from "lucide-react";
import { uberLink, pathaoLink, hospitalAddress, copyText, toLocalInput, fromLocalInput } from "../../utils/rideLinks";
import { parseError } from "../../utils/errors";
import useT from "../../i18n/useT";
import dict from "../../i18n/rides";

const DATE_TIME = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }; // toLocaleDateString rejects timeStyle
const providerLabel = (t, p) => t(`provider_${["uber", "pathao", "other"].includes(p) ? p : "other"}`);

// Uber / Pathao buttons with the hospital as the destination.
// forDonor: the requester books for someone else (pickup is chosen in the app).
export function RideAppButtons({ hospital, forDonor = false }) {
  const { t } = useT(dict);
  const address = hospitalAddress(hospital);
  const pinned = Number.isFinite(hospital?.lat) && Number.isFinite(hospital?.lng);

  const copy = async () => {
    if (address && (await copyText(address))) toast.success(t("addressCopied"));
  };

  const link = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <a
          href={uberLink(hospital, { fromMyLocation: !forDonor })}
          target="_blank"
          rel="noopener noreferrer"
          onClick={pinned ? undefined : copy}
          className={`${link} bg-black hover:bg-gray-800`}
        >
          <Car size={16} />
          {t("openUber")}
        </a>
        <a
          href={pathaoLink()}
          target="_blank"
          rel="noopener noreferrer"
          onClick={copy}
          className={`${link} bg-[#e2136e] hover:bg-[#c00f5d]`}
        >
          <Car size={16} />
          {t("openPathao")}
        </a>
        {address && (
          <button type="button" onClick={copy} className="btn-secondary px-4">
            <Copy size={15} />
            {t("copyAddress")}
          </button>
        )}
      </div>
      {address && <p className="text-xs text-gray-600">{t("destination", { address })}</p>}
      <ul className="space-y-1.5 text-xs text-gray-600">
        {forDonor && (
          <li className="flex items-start gap-2">
            <Info size={14} className="mt-0.5 shrink-0 text-brand-blue" />
            {t("requesterTip")}
          </li>
        )}
        <li className="flex items-start gap-2">
          <Info size={14} className="mt-0.5 shrink-0 text-brand-blue" />
          {pinned ? t("pathaoTip") : t("noPinTip")}
        </li>
      </ul>
    </div>
  );
}

const inputClass =
  "mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200";

// Saves a booking: onSave(body) must return a promise
export function RideForm({ initial, onSave, onClose, showPickupAddress = true }) {
  const { t } = useT(dict);
  const [form, setForm] = useState(() => ({
    provider: initial?.provider || "uber",
    driverName: initial?.driverName || "",
    driverPhone: initial?.driverPhone || "",
    vehicle: initial?.vehicle || "",
    pickupAddress: initial?.pickupAddress || "",
    pickupAt: toLocalInput(initial?.pickupAt),
    note: initial?.note || "",
  }));
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    const body = { provider: form.provider };
    for (const k of ["driverName", "driverPhone", "vehicle", "pickupAddress", "note"]) {
      const v = form[k].trim();
      if (v) body[k] = v;
    }
    if (form.pickupAt) body.pickupAt = fromLocalInput(form.pickupAt);
    setSaving(true);
    try {
      await onSave(body);
      toast.success(t("rideSaved"));
      onClose?.();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  }

  const opt = <span className="font-normal text-gray-400"> ({t("optional")})</span>;
  return (
    <form onSubmit={submit} className="space-y-3">
      <fieldset>
        <legend className="text-sm font-medium text-gray-700">{t("provider")}</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {["uber", "pathao", "other"].map((p) => (
            <label
              key={p}
              className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm font-semibold transition ${
                form.provider === p ? "border-brand-blue bg-blue-50 text-brand-blue" : "border-gray-300 text-gray-600 hover:bg-gray-50"
              }`}
            >
              <input type="radio" name="provider" value={p} checked={form.provider === p} onChange={set("provider")} className="sr-only" />
              {providerLabel(t, p)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-gray-700">
          {t("driverName")}
          {opt}
          <input value={form.driverName} onChange={set("driverName")} maxLength={60} className={inputClass} />
        </label>
        <label className="block text-sm font-medium text-gray-700">
          {t("driverPhone")}
          {opt}
          <input type="tel" inputMode="tel" value={form.driverPhone} onChange={set("driverPhone")} maxLength={20} pattern="\+?[0-9][0-9 \-]{5,18}" className={inputClass} />
        </label>
        <label className="block text-sm font-medium text-gray-700 sm:col-span-2">
          {t("vehicle")}
          {opt}
          <input value={form.vehicle} onChange={set("vehicle")} maxLength={80} placeholder={t("vehiclePlaceholder")} className={inputClass} />
        </label>
        {showPickupAddress && (
          <label className="block text-sm font-medium text-gray-700">
            {t("pickupAddress")}
            {opt}
            <input value={form.pickupAddress} onChange={set("pickupAddress")} maxLength={200} className={inputClass} />
          </label>
        )}
        <label className="block text-sm font-medium text-gray-700">
          {t("pickupAt")}
          {opt}
          <input type="datetime-local" value={form.pickupAt} onChange={set("pickupAt")} className={inputClass} />
        </label>
        <label className="block text-sm font-medium text-gray-700 sm:col-span-2">
          {t("note")}
          {opt}
          <input value={form.note} onChange={set("note")} maxLength={300} placeholder={t("notePlaceholder")} className={inputClass} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? t("saving") : t("save")}
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className="btn-secondary">
            {t("close")}
          </button>
        )}
      </div>
    </form>
  );
}

// The saved booking: app, driver, vehicle, pickup
export function RideDetails({ ride }) {
  const { t, date } = useT(dict);
  if (!ride) return null;
  const row = "flex items-start gap-2";
  return (
    <div className="space-y-1.5 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-700">
      <p className={`${row} font-semibold`}>
        <Car size={16} className="mt-0.5 shrink-0 text-gray-500" />
        {t("via", { app: providerLabel(t, ride.provider) })}
        {ride.vehicle && <span className="font-normal"> · {ride.vehicle}</span>}
      </p>
      {(ride.driverName || ride.driverPhone) && (
        <p className={row}>
          <User size={16} className="mt-0.5 shrink-0 text-gray-500" />
          <span>
            {t("driver")}: {[ride.driverName, ride.driverPhone].filter(Boolean).join(" · ")}
          </span>
        </p>
      )}
      {ride.pickupAddress && (
        <p className={row}>
          <MapPin size={16} className="mt-0.5 shrink-0 text-gray-500" />
          {t("pickup")}: {ride.pickupAddress}
        </p>
      )}
      {ride.pickupAt && (
        <p className={row}>
          <Clock size={16} className="mt-0.5 shrink-0 text-gray-500" />
          {date(ride.pickupAt, DATE_TIME)}
        </p>
      )}
      {ride.note && (
        <p className={row}>
          <StickyNote size={16} className="mt-0.5 shrink-0 text-gray-500" />
          {ride.note}
        </p>
      )}
      {ride.status === "booked" && ride.driverPhone && (
        <a
          href={`tel:${ride.driverPhone.replace(/[^\d+]/g, "")}`}
          className="mt-1 inline-flex items-center gap-1 rounded-lg bg-brand-red px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark"
        >
          <Phone size={14} />
          {t("callDriver")}
        </a>
      )}
    </div>
  );
}
