import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { BadgeCheck, BellRing, MapPin, Phone, MessageCircle, RefreshCw, Users, CheckCircle2, HeartHandshake, XCircle, Hourglass } from "lucide-react";
import { getMatches, notifyMatches, getResponses, confirmDonation, undoDonation, cancelDonation, rateDonor } from "../services/requests";
import { Stars, StarPicker, RatingBadge } from "./RatingStars";
import { useChatEvent } from "../context/MessagesContext";
import { parseError } from "../utils/errors";
import { toWhatsAppNumber } from "../utils/phone";
import Spinner from "./Spinner";
import UserAvatar from "./UserAvatar";
import useT from "../i18n/useT";
import requests from "../i18n/requests";

// Label shown as t(`resp_${key}`)
const RESPONSE = {
  accepted: "bg-green-50 text-green-700",
  declined: "bg-gray-100 text-gray-500",
  pending: "bg-amber-50 text-amber-700",
  cancelled: "bg-gray-100 text-gray-500",
};

function ContactButtons({ phone }) {
  const { t } = useT(requests);
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      <a
        href={`tel:${phone}`}
        className="flex items-center justify-center gap-1 rounded-lg bg-brand-red px-2 py-2 text-sm font-semibold text-white transition hover:bg-brand-red-dark"
      >
        <Phone size={15} />
        {t("call")}
      </a>
      <a
        href={`https://wa.me/${toWhatsAppNumber(phone)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-center gap-1 rounded-lg bg-green-600 px-2 py-2 text-sm font-semibold text-white transition hover:bg-green-700"
      >
        <MessageCircle size={15} />
        WhatsApp
      </a>
    </div>
  );
}

// Two-sided confirmation, requester's side: the donation is recorded only after both the
// requester and the donor confirm it. Either side can also cancel it before it is recorded.
function DonationConfirm({ requestId, donor, onDone }) {
  const { t } = useT(requests);
  const [busy, setBusy] = useState(false);

  async function run(action) {
    let reason;
    if (action === "cancel") {
      if (!window.confirm(t("cancelDonationAsk", { name: donor.name }))) return;
      reason = window.prompt(t("cancelReasonAsk"), "");
      if (reason === null) return;
    }
    setBusy(true);
    try {
      if (action === "confirm") {
        const data = await confirmDonation(requestId, donor.donorId);
        toast.success(data?.state?.recorded ? t("donationConfirmedToast", { name: donor.name }) : t("waitingDonorToast", { name: donor.name }));
      } else if (action === "undo") {
        await undoDonation(requestId, donor.donorId);
        toast.success(t("donationUndone"));
      } else {
        await cancelDonation(requestId, donor.donorId, reason.trim());
        toast.success(t("donationCancelledToast"));
      }
      onDone(action);
    } catch (err) {
      toast.error(parseError(err).message);
      onDone("error");
    } finally {
      setBusy(false);
    }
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

  if (donor.donationConfirmed) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-green-100 px-3 py-2 text-sm font-semibold text-green-800">
        <span className="flex items-center gap-1">
          <HeartHandshake size={16} />
          {t("donationConfirmed")}
        </span>
        {undoBtn}
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-2">
      {donor.requesterConfirmed ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          <span className="flex items-center gap-1">
            <Hourglass size={15} />
            {t("waitingForDonor")}
          </span>
          {undoBtn}
        </div>
      ) : (
        <>
          {donor.donorConfirmed && (
            <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm font-medium text-brand-blue">{t("donorSaysDonated")}</p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => run("confirm")}
            title={t("confirmDonationHint")}
            className="flex w-full items-center justify-center gap-1 rounded-lg border border-green-600 bg-white px-2 py-2 text-sm font-semibold text-green-700 transition hover:bg-green-50 disabled:opacity-60"
          >
            <HeartHandshake size={15} />
            {t("confirmDonation")}
          </button>
        </>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={() => run("cancel")}
        className="flex w-full items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-gray-500 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
      >
        <XCircle size={14} />
        {t("cancelDonation")}
      </button>
    </div>
  );
}

// After a completed donation the requester rates the donor (1-5 stars and an optional comment).
// They can change it later; the donor sees it and it adds to the donor's average.
function RateDonor({ requestId, donor, onDone }) {
  const { t } = useT(requests);
  const review = donor.review;
  const [editing, setEditing] = useState(!review);
  const [stars, setStars] = useState(review?.stars || 0);
  const [comment, setComment] = useState(review?.comment || "");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!stars) return toast.error(t("rateChooseStars"));
    setBusy(true);
    try {
      await rateDonor(requestId, donor.donorId, stars, comment.trim());
      toast.success(t("rateThanks", { name: donor.name }));
      setEditing(false);
      onDone();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setBusy(false);
    }
  }

  if (!editing && review) {
    return (
      <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-medium text-gray-700">
            {t("yourRating")} <Stars value={review.stars} />
          </span>
          <button type="button" onClick={() => setEditing(true)} className="text-xs font-semibold text-brand-blue hover:underline">
            {t("changeRating")}
          </button>
        </div>
        {review.comment && <p className="mt-1 text-gray-600">“{review.comment}”</p>}
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-amber-200 bg-white px-3 py-3">
      <p className="text-sm font-semibold text-gray-800">{t("rateDonorTitle", { name: donor.name })}</p>
      <div className="mt-1">
        <StarPicker value={stars} onChange={setStars} disabled={busy} labelFor={(n) => t("rateStars", { count: n })} />
      </div>
      <textarea
        rows={2}
        maxLength={300}
        value={comment}
        disabled={busy}
        onChange={(e) => setComment(e.target.value)}
        placeholder={t("rateCommentPlaceholder")}
        className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
      />
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="rounded-lg bg-amber-500 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:opacity-60"
        >
          {busy ? t("rateSaving") : t("rateSave")}
        </button>
        {review && (
          <button type="button" onClick={() => setEditing(false)} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-gray-500 hover:bg-gray-100">
            {t("rateCancel")}
          </button>
        )}
      </div>
    </div>
  );
}

// Shown to the requester (and bank staff / admins) of a request.
// part: "find" = matching donors, counts and the notify button (first step);
//       "donors" = donors who said yes, with donation confirmation and cancelled ones (last step);
//       omitted = both in one card.
// refreshKey: change it to reload (the page bumps it so both parts stay in step).
// onDonorsChanged: called when a donor's donation changed (confirmed, cancelled...), so the page
// can refresh the other part and the panels that list accepted donors (rides, trips)
// canRate: only the person who posted the request rates donors (not admins or staff)
export default function DonorMatches({ requestId, active, part, refreshKey = 0, onChanged, onDonorsChanged, canConfirm = false, canRate = false }) {
  const showFind = part !== "donors";
  const showDonors = part !== "find";
  const { t, n: num, dist } = useT(requests);
  const [includeOther, setIncludeOther] = useState(false);
  const [version, setVersion] = useState(0);
  const [notifying, setNotifying] = useState(false);
  const [result, setResult] = useState({ key: null, matches: [], groups: [], note: "", responses: null, error: null });

  // A result counts only if it belongs to the current search, so "loading" is worked out here
  const loadKey = `${requestId}|${active}|${includeOther}|${version}|${refreshKey}`;
  const status = result.key !== loadKey ? "loading" : result.error ? "error" : "ready";

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      active && showFind ? getMatches(requestId, { limit: 10, includeOtherDistricts: includeOther }) : null,
      getResponses(requestId),
    ])
      .then(([m, r]) => {
        if (cancelled) return;
        setResult({
          key: loadKey,
          matches: m?.matches || [],
          groups: m?.compatibleGroups || [],
          note: m?.note || "",
          responses: r,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setResult({ key: loadKey, matches: [], groups: [], note: "", responses: null, error: err });
      });

    return () => {
      cancelled = true;
    };
  }, [requestId, active, includeOther, loadKey, showFind]);

  // The donor confirmed or cancelled on their side: refresh the list live
  useChatEvent(
    "donation:update",
    useCallback(
      (msg) => {
        if (msg && String(msg.requestId) === String(requestId) && showDonors) {
          setVersion((v) => v + 1);
          onDonorsChanged?.();
        }
      },
      [requestId, onDonorsChanged, showDonors]
    )
  );

  async function notify() {
    setNotifying(true);
    try {
      const data = await notifyMatches(requestId, { limit: 10, includeOtherDistricts: includeOther });
      const n = data.notified?.length ?? 0;
      if (n > 0) {
        toast.success(t("notified", { count: n }));
      } else if (data.capReached) {
        toast(t("capReached"));
      } else if (data.skipped?.cooldown > 0) {
        toast(t("cooldown"));
      } else {
        toast(t("noNew"));
      }
      setVersion((v) => v + 1);
      onDonorsChanged?.();
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setNotifying(false);
    }
  }

  const { matches, groups, note, responses, error } = result;
  const counts = responses?.counts;
  const accepted = responses?.accepted || [];
  const cancelled = responses?.cancelled || [];

  const donorLists = (
    <>
    {accepted.length > 0 && (
      <div className="mt-5">
        {!part && (
          <h3 className="flex items-center gap-2 text-sm font-semibold text-green-700">
            <CheckCircle2 size={17} />
            {t("saidYes")}
          </h3>
        )}
        {canConfirm && <p className="mt-1 text-sm text-gray-500">{t("confirmDonationHint")}</p>}
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {accepted.map((d) => (
            <div key={d.donorId} className="rounded-xl border border-green-200 bg-green-50/50 p-4">
              <p className="flex items-center gap-2 font-semibold text-gray-900">
                <UserAvatar name={d.name} src={d.avatar} size="h-8 w-8 text-xs" />
                {d.name}
                {d.isVerified && <BadgeCheck size={16} className="text-brand-blue" aria-label={t("verifiedDonor")} />}
                <RatingBadge rating={d.rating} className="ml-auto" />
              </p>
              <p className="text-sm text-gray-500">
                {d.bloodGroup} · {[d.upazila, dist(d.district)].filter(Boolean).join(", ")}
              </p>
              {d.phone && <p className="mt-1 text-sm font-medium text-gray-700">{d.phone}</p>}
              {d.phone && <ContactButtons phone={d.phone} />}
              {canConfirm && (
                <DonationConfirm
                  requestId={requestId}
                  donor={d}
                  onDone={() => {
                    setVersion((v) => v + 1);
                    onDonorsChanged?.();
                  }}
                />
              )}
              {canRate && d.donationConfirmed && (
                <RateDonor key={d.review?.stars || 0} requestId={requestId} donor={d} onDone={() => setVersion((v) => v + 1)} />
              )}
            </div>
          ))}
        </div>
      </div>
    )}

    {cancelled.length > 0 && (
      <div className="mt-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-500">
          <XCircle size={17} />
          {t("cancelledDonors")}
        </h3>
        <ul className="mt-2 space-y-2">
          {cancelled.map((d) => (
            <li key={d.donorId} className="flex items-start gap-3 rounded-xl bg-gray-50 px-4 py-3 text-sm">
              <UserAvatar name={d.name} src={d.avatar} size="h-8 w-8 text-xs" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-gray-700">
                  {d.name} <span className="font-normal text-gray-500">· {d.bloodGroup}</span>
                </p>
                <p className="text-gray-500">
                  {t(d.cancelledBy === "donor" ? "cancelledByDonor" : "cancelledByRequester")}
                  {d.cancelReason && ` · ${t("reasonText", { reason: d.cancelReason })}`}
                </p>
                {canRate && d.cancelledBy === "donor" && (
                  <RateDonor key={d.review?.stars || 0} requestId={requestId} donor={d} onDone={() => setVersion((v) => v + 1)} />
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    )}
    </>
  );

  // Last step: donors who said yes (confirm or cancel each donation). Hidden until someone says yes.
  if (part === "donors") {
    if (status !== "ready" || (accepted.length === 0 && cancelled.length === 0)) return null;
    return (
      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <h2 className="flex items-center gap-2 font-semibold text-brand-blue">
          <HeartHandshake size={19} />
          {t("saidYes")}
        </h2>
        {donorLists}
      </section>
    );
  }

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold text-brand-blue">
            <Users size={19} />
            {t("matchingDonors")}
          </h2>
          {groups.length > 0 && (
            <p className="mt-1 text-sm text-gray-500">{t("compatible", { groups: groups.join(", ") })}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => setVersion((v) => v + 1)}
          aria-label={t("refresh")}
          className="rounded-lg border border-gray-200 p-2 text-gray-500 transition hover:bg-gray-50"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {status === "loading" && <Spinner className="py-10" />}

      {status === "error" && (
        <div className="mt-4 text-center">
          <p className="text-sm text-red-600">{parseError(error).message}</p>
          <button
            type="button"
            onClick={() => setVersion((v) => v + 1)}
            className="mt-3 rounded-lg bg-brand-red px-5 py-2 text-sm font-semibold text-white transition hover:bg-brand-red-dark"
          >
            {t("common:tryAgain")}
          </button>
        </div>
      )}

      {status === "ready" && (
        <>
          {counts && counts.notified > 0 && (
            <div className={`mt-4 grid gap-2 text-center ${counts.cancelled > 0 ? "grid-cols-3 sm:grid-cols-5" : "grid-cols-4"}`}>
              {[
                ["countNotified", counts.notified],
                ["countWaiting", counts.pending],
                ["countAccepted", counts.accepted],
                ["countDeclined", counts.declined],
                ...(counts.cancelled > 0 ? [["countCancelled", counts.cancelled]] : []),
              ].map(([label, n]) => (
                <div key={label} className="rounded-xl bg-gray-50 px-2 py-3">
                  <p className="text-xl font-bold text-gray-900">{num(n)}</p>
                  <p className="text-xs text-gray-500">{t(label)}</p>
                </div>
              ))}
            </div>
          )}

          {showDonors && donorLists}

          {active && (
            <>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={includeOther}
                    onChange={(e) => setIncludeOther(e.target.checked)}
                    className="h-4 w-4 accent-brand-red"
                  />
                  {t("includeOther")}
                </label>
                <button
                  type="button"
                  onClick={notify}
                  disabled={notifying}
                  className="flex items-center gap-2 rounded-lg bg-brand-red px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark disabled:opacity-50"
                >
                  <BellRing size={16} />
                  {notifying ? t("notifying") : t("notify")}
                </button>
              </div>

              {matches.length === 0 ? (
                <p className="mt-4 rounded-xl bg-gray-50 px-4 py-6 text-center text-sm text-gray-500">
                  {t("noMatches")}
                  {!includeOther && t("tryOther")}
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-gray-100">
                  {matches.map((m) => {
                    const state = m.notified ? (RESPONSE[m.response] ? m.response : "pending") : null;
                    return (
                      <li key={m.donorId} className="flex items-start gap-3 py-4">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-red-50 text-base font-extrabold text-brand-red">
                          {m.bloodGroup}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-x-2 font-semibold text-gray-900">
                            <span className="flex items-center gap-1">
                              {m.name || t("donor")}
                              {m.isVerified && <BadgeCheck size={16} className="text-brand-blue" aria-label={t("verifiedDonor")} />}
                            </span>
                            {state && (
                              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${RESPONSE[state]}`}>
                                {t(`resp_${state}`)}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 flex items-center gap-1 text-sm text-gray-500">
                            <MapPin size={13} className="shrink-0" />
                            {[m.upazila, dist(m.district)].filter(Boolean).join(", ") || t("locationNotSet")}
                            {m.distanceKm != null && t("kmAway", { km: Math.round(m.distanceKm * 10) / 10 })}
                          </p>
                          {m.reasons?.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {m.reasons.map((r) => (
                                <span key={r} className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-brand-blue">
                                  {r}
                                </span>
                              ))}
                            </div>
                          )}
                          {m.phone && (
                            <a href={`tel:${m.phone}`} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-blue hover:underline">
                              <Phone size={14} />
                              {m.phone}
                            </a>
                          )}
                        </div>
                        <span className="shrink-0 rounded-lg bg-gray-50 px-2.5 py-1 text-xs font-semibold text-gray-600" title={t("matchScore")}>
                          {t("pts", { score: m.score })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {note && <p className="mt-3 text-xs text-gray-400">{note}</p>}
            </>
          )}
        </>
      )}
    </section>
  );
}
