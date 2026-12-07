import { useState } from "react";
import toast from "react-hot-toast";
import { Car, Phone, Pencil, X } from "lucide-react";
import UserAvatar from "../UserAvatar";
import { RideAppButtons, RideForm, RideDetails } from "./RideParts";
import { RIDE_CHIP } from "./rideChip";
import useRides from "./useRides";
import { bookRide, cancelRide } from "../../services/rides";
import { parseError } from "../../utils/errors";
import useT from "../../i18n/useT";
import dict from "../../i18n/rides";

// Requester's view: book an Uber/Pathao ride for each donor who accepted
export default function RequesterRidesPanel({ requestId }) {
  const { t } = useT(dict);
  const { loaded, hidden, hospital, rides, setRide } = useRides(requestId);
  const [open, setOpen] = useState(null); // donorId whose booking form is open
  const [busy, setBusy] = useState(false);

  if (hidden) return null;

  async function onCancel(donorId) {
    if (!window.confirm(t("confirmCancelRide"))) return;
    setBusy(true);
    try {
      const data = await cancelRide(requestId, donorId);
      setRide(donorId, data.ride);
      toast.success(t("rideCancelled"));
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm" aria-labelledby="rides-panel-title">
      <h2 id="rides-panel-title" className="flex items-center gap-2 font-semibold text-brand-blue">
        <Car size={18} />
        {t("panelTitle")}
      </h2>
      <p className="mt-1 text-sm text-gray-500">{t("panelText")}</p>

      {!loaded ? (
        <p className="mt-3 text-sm text-gray-400">{t("loading")}</p>
      ) : rides.length === 0 ? (
        <p className="mt-4 rounded-lg bg-gray-50 px-3 py-3 text-sm text-gray-600">{t("noAccepted")}</p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100">
          {rides.map((row) => {
            const id = String(row.donorId);
            const ride = row.ride;
            const live = ride?.status === "booked";
            const mine = live && ride.bookedBy === "requester";
            const byDonor = live && ride.bookedBy === "donor";
            const editing = open === id;
            return (
              <li key={id} className="py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <UserAvatar name={row.name} src={row.avatar} tone="blue" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-gray-800">
                      <span className="break-words">{row.name}</span>
                      {row.bloodGroup && <span className="text-xs font-bold text-brand-red">{row.bloodGroup}</span>}
                      {ride && (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${RIDE_CHIP[ride.status]}`}>
                          {t(`status_${ride.status}`)}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {mine
                        ? t("bookedByYou")
                        : byDonor
                          ? t("bookedByDonor")
                          : ride?.status === "cancelled"
                            ? t(ride.cancelledBy === "donor" ? "cancelledByDonor" : "cancelledByYou")
                            : ""}
                    </p>
                  </div>
                  {row.phone && (
                    <a
                      href={`tel:${row.phone}`}
                      aria-label={`${t("callDonor")}: ${row.name}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
                    >
                      <Phone size={15} />
                    </a>
                  )}
                  {!live && !editing && (
                    <button type="button" onClick={() => setOpen(id)} className="btn-primary px-4 py-2">
                      <Car size={15} />
                      {t("bookForDonor")}
                    </button>
                  )}
                </div>

                {live && !editing && (
                  <div className="mt-3 space-y-2">
                    <RideDetails ride={ride} />
                    {mine && (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => setOpen(id)} className="btn-secondary px-4 py-2">
                          <Pencil size={14} />
                          {t("editRide")}
                        </button>
                        <button type="button" disabled={busy} onClick={() => onCancel(id)} className="btn-secondary px-4 py-2 text-red-600">
                          <X size={14} />
                          {t("cancelRide")}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {editing && (
                  <div className="mt-3 space-y-4 rounded-xl border border-blue-100 bg-blue-50/40 p-4">
                    {!mine && (
                      <div>
                        <h3 className="mb-2 text-sm font-semibold text-gray-800">{t("step1")}</h3>
                        <RideAppButtons hospital={hospital} forDonor />
                      </div>
                    )}
                    <div>
                      {!mine && <h3 className="mb-2 text-sm font-semibold text-gray-800">{t("step2")}</h3>}
                      <RideForm
                        initial={mine ? ride : null}
                        onSave={async (body) => {
                          const data = await bookRide(requestId, id, body);
                          setRide(id, data.ride);
                        }}
                        onClose={() => setOpen(null)}
                      />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-gray-400">{t("appsNote")}</p>
    </section>
  );
}
