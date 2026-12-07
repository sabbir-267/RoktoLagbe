import { useState } from "react";
import toast from "react-hot-toast";
import { HeartHandshake, Hourglass, XCircle } from "lucide-react";
import { confirmDonation, undoDonation, cancelDonation } from "../services/requests";
import { parseError } from "../utils/errors";
import useT from "../i18n/useT";
import requests from "../i18n/requests";
import { Stars } from "./RatingStars";

// Two-sided confirmation, donor's side: after giving blood the donor confirms it here; it is
// recorded once the requester confirms too. The donor can also cancel before it is recorded.
// Props: request (normalized, myResponse "accepted" | "cancelled"), active, onChanged
export default function DonorDonationCard({ request: r, active, onChanged }) {
  const { t, date } = useT(requests);
  const [busy, setBusy] = useState(false);
  const d = r.myDonation || {};

  async function run(action) {
    let reason;
    if (action === "cancel") {
      if (!window.confirm(t("donorCancelAsk"))) return;
      reason = window.prompt(t("cancelReasonAsk"), "");
      if (reason === null) return;
    }
    setBusy(true);
    try {
      if (action === "confirm") {
        const data = await confirmDonation(r.id, "me");
        toast.success(data?.state?.recorded ? t("toastDonorRecorded") : t("toastDonorWaiting"));
      } else if (action === "undo") {
        await undoDonation(r.id, "me");
        toast.success(t("donationUndone"));
      } else {
        await cancelDonation(r.id, "me", reason.trim());
        toast.success(t("donationCancelledToast"));
      }
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  if (r.myResponse === "cancelled") {
    return (
      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="flex items-center gap-2 font-semibold text-brand-blue">
          <HeartHandshake size={19} />
          {t("yourDonation")}
        </h2>
        <p className="mt-3 rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-600">
          {t(d.cancelledBy === "requester" ? "requesterCancelled" : "youCancelled")}
          {d.cancelReason && <span className="mt-1 block text-gray-500">{t("reasonText", { reason: d.cancelReason })}</span>}
        </p>
        {d.review && (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm">
            <p className="flex items-center gap-2 font-medium text-gray-700">
              {t("requesterRatedYou")} <Stars value={d.review.stars} />
            </p>
            {d.review.comment && <p className="mt-1 text-gray-600">“{d.review.comment}”</p>}
          </div>
        )}
      </section>
    );
  }

  const undoBtn = (
    <button
      type="button"
      disabled={busy}
      onClick={() => run("undo")}
      className="text-xs font-semibold text-gray-600 underline hover:text-red-600 disabled:opacity-50"
    >
      {t("undo")}
    </button>
  );

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm">
      <h2 className="flex items-center gap-2 font-semibold text-brand-blue">
        <HeartHandshake size={19} />
        {t("yourDonation")}
      </h2>
      {active && !d.recorded && <p className="mt-3 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">{t("youAccepted")}</p>}

      {d.recorded ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-green-100 px-4 py-3 text-sm font-semibold text-green-800">
          <span>{t("donationRecorded")}</span>
          {undoBtn}
        </div>
      ) : null}
      {d.recorded && d.review ? (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-gray-700">
            {t("requesterRatedYou")} <Stars value={d.review.stars} />
          </p>
          {d.review.comment && <p className="mt-1 text-gray-600">“{d.review.comment}”</p>}
        </div>
      ) : null}
      {d.recorded ? null : d.donorConfirmed ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          <span className="flex items-center gap-1">
            <Hourglass size={15} />
            {t("youConfirmedWaiting")}
          </span>
          {undoBtn}
        </div>
      ) : (
        <>
          <p className="mt-3 text-sm text-gray-600">
            {d.requesterConfirmed
              ? t("requesterConfirmedAsk", { date: date(d.donatedAt, { day: "numeric", month: "short", year: "numeric" }) })
              : t("didYouDonate")}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => run("confirm")}
            className="mt-3 flex items-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60"
          >
            <HeartHandshake size={16} />
            {t("iDonated")}
          </button>
        </>
      )}

      {!d.recorded && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run("cancel")}
          className="mt-3 flex items-center gap-1 text-sm font-semibold text-gray-500 transition hover:text-red-600 disabled:opacity-60"
        >
          <XCircle size={15} />
          {t("cancelDonation")}
        </button>
      )}
    </section>
  );
}
