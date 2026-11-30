import { useState } from "react";
import { Link } from "react-router-dom";
import { Phone, MessageCircle, ShieldCheck, X } from "lucide-react";
import { toWhatsAppNumber } from "../../utils/phone";
import { RIDE_STATUS_CHIP } from "../../services/riders";
import useT from "../../i18n/useT";
import dict from "../../i18n/riders";

// "Rides are always free – never pay"
export function FreeRideNotice({ compact = false }) {
  const { t } = useT(dict);
  return (
    <div className="flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2.5 text-sm text-green-900">
      <ShieldCheck size={18} className="mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
      <div>
        <p className="font-semibold">{t("freeTitle")}</p>
        {!compact && (
          <p className="mt-0.5 text-xs text-green-800">
            {t("freeBody")}{" "}
            <Link to="/complaints" className="font-semibold underline">
              {t("reportProblem")}
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

export function RideStatusChip({ status }) {
  const { t } = useT(dict);
  if (!status) return null;
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${RIDE_STATUS_CHIP[status] || RIDE_STATUS_CHIP.cancelled}`}>
      {t(`ride_${status}`)}
    </span>
  );
}

// Call + WhatsApp buttons for a phone number
export function ContactButtons({ phone, name }) {
  const { t } = useT(dict);
  if (!phone) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <a
        href={`tel:${phone}`}
        className="inline-flex items-center gap-2 rounded-lg bg-brand-blue px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90"
        aria-label={name ? t("callName", { name }) : t("call")}
      >
        <Phone size={16} aria-hidden="true" /> {t("call")}
      </a>
      <a
        href={`https://wa.me/${toWhatsAppNumber(phone)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-green-700"
      >
        <MessageCircle size={16} aria-hidden="true" /> {t("whatsapp")}
      </a>
    </div>
  );
}

// "Cancel ride" with an optional reason, asked inline before cancelling
export function CancelRide({ onCancel, busy, label }) {
  const { t } = useT(dict);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  if (!open) {
    return (
      <button type="button" disabled={busy} onClick={() => setOpen(true)} className="btn-secondary">
        <X size={16} aria-hidden="true" /> {label || t("cancelRide")}
      </button>
    );
  }

  return (
    <div className="w-full rounded-xl border border-gray-200 bg-gray-50 p-3">
      <label className="block">
        <span className="text-sm font-medium text-gray-700">{t("cancelReason")}</span>
        <input
          type="text"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("cancelReasonPlaceholder")}
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            const ok = await onCancel(reason.trim());
            if (ok) {
              setOpen(false);
              setReason("");
            }
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-red px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-60"
        >
          {busy ? t("cancelling") : t("confirmCancel")}
        </button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn-secondary px-4 py-2">
          {t("keepRide")}
        </button>
      </div>
    </div>
  );
}
