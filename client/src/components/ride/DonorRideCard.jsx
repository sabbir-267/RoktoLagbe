import { useState } from "react";
import toast from "react-hot-toast";
import { Car, Pencil, X, Loader2 } from "lucide-react";
import { RideAppButtons, RideForm, RideDetails } from "./RideParts";
import { RIDE_CHIP } from "./rideChip";
import useRides from "./useRides";
import { bookRide, cancelRide } from "../../services/rides";
import { parseError } from "../../utils/errors";
import useT from "../../i18n/useT";
import dict from "../../i18n/rides";

// Donor's view: a ride the requester booked for them, or book their own Uber/Pathao
export default function DonorRideCard({ requestId }) {
  const { t } = useT(dict);
  const { loaded, hidden, hospital, rides, setRide } = useRides(requestId);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  if (hidden) return null;
  if (!loaded) {
    return (
      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <Loader2 size={20} className="animate-spin text-gray-400" aria-label={t("loading")} />
      </section>
    );
  }

  const row = rides[0];
  const ride = row?.ride;
  const live = ride?.status === "booked";
  const fromRequester = live && ride.bookedBy === "requester";
  const own = live && ride.bookedBy === "donor";
  const requesterCancelled = ride?.status === "cancelled" && ride.bookedBy === "requester" && ride.cancelledBy === "requester";

  async function onCancel() {
    if (!window.confirm(fromRequester ? t("confirmDontNeed") : t("confirmCancelRide"))) return;
    setBusy(true);
    try {
      const data = await cancelRide(requestId, "me");
      setRide(data.donorId, data.ride);
      toast.success(t("rideCancelled"));
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
    }
  }

  const save = async (body) => {
    const data = await bookRide(requestId, "me", body);
    setRide(data.donorId, data.ride);
  };

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm" aria-labelledby="ride-card-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ride-card-title" className="flex items-center gap-2 font-semibold text-brand-blue">
          <Car size={18} />
          {fromRequester ? t("rideForYou") : own ? t("yourRide") : t("donorTitle")}
        </h2>
        {live && (
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${RIDE_CHIP.booked}`}>{t("status_booked")}</span>
        )}
      </div>

      {fromRequester && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-gray-600">{t("rideForYouText")}</p>
          <RideDetails ride={ride} />
          <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary px-4 py-2">
            <X size={14} />
            {t("dontNeed")}
          </button>
        </div>
      )}

      {own && !editing && (
        <div className="mt-3 space-y-3">
          <RideDetails ride={ride} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setEditing(true)} className="btn-secondary px-4 py-2">
              <Pencil size={14} />
              {t("editRide")}
            </button>
            <button type="button" disabled={busy} onClick={onCancel} className="btn-secondary px-4 py-2 text-red-600">
              <X size={14} />
              {t("cancelRide")}
            </button>
          </div>
        </div>
      )}

      {own && editing && (
        <div className="mt-3">
          <RideForm initial={ride} onSave={save} onClose={() => setEditing(false)} />
        </div>
      )}

      {!live && (
        <div className="mt-2 space-y-4">
          {requesterCancelled && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t("cancelledByRequester")}</p>
          )}
          <p className="text-sm text-gray-500">{t("donorText")}</p>
          <RideAppButtons hospital={hospital} />
          {editing ? (
            <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
              <p className="mb-3 text-sm text-gray-600">{t("alreadyBookedText")}</p>
              <RideForm onSave={save} onClose={() => setEditing(false)} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-sm font-semibold text-brand-blue hover:underline"
            >
              {t("alreadyBooked")}
            </button>
          )}
        </div>
      )}

      <p className="mt-4 text-xs text-gray-400">{t("appsNote")}</p>
    </section>
  );
}
