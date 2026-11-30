import { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  Bike, Inbox, CheckCircle2, Navigation, MapPin, Hospital, Clock, RefreshCw, ShieldAlert, Check, X, ExternalLink,
  UserRound, History as HistoryIcon, Droplet,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useChatEvent } from "../../context/MessagesContext";
import {
  getMyRider, updateMyRider, setRiderAvailability, getRiderRides, acceptRide, declineRide, pickedUpRide, completeRide,
  cancelRide, ONE_SEAT_VEHICLES, RIDE_ACTIVE,
} from "../../services/riders";
import { DIVISIONS, DIVISION_NAMES, divisionOfDistrict } from "../../data/bangladesh";
import { haversineKm } from "../../components/map/geo";
import { parseError } from "../../utils/errors";
import useT from "../../i18n/useT";
import dict from "../../i18n/riders";
import usePageTitle from "../../hooks/usePageTitle";
import {
  useNow, msLeft, shownStatus, riderPoint, pointOf, hospitalText, directionsUrl, pickupTarget, hospitalTarget, isAsap, firstName,
} from "../../components/ride/rideHelpers";
import { FreeRideNotice, RideStatusChip, ContactButtons, CancelRide } from "../../components/ride/RideBits";
import LocationPicker from "../../components/map/LocationPicker";
import FormField from "../../components/FormField";
import SelectField from "../../components/SelectField";
import Spinner from "../../components/Spinner";
import UserAvatar from "../../components/UserAvatar";

const REFRESH_MS = 60_000;
const UNTIL_HOURS = [1, 2, 4, 8, 12, 24];
const TIME_FMT = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
const CLOCK_FMT = { hour: "numeric", minute: "2-digit" };
const EMPTY_RIDES = { status: "loading", incoming: [], active: [], history: [], error: null };

function StatCard({ icon: Icon, label, value, tone = "text-brand-blue" }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <div className={`flex items-center gap-2 text-sm font-medium ${tone}`}>
        <Icon size={18} aria-hidden="true" />
        {label}
      </div>
      <div className="mt-2 text-3xl font-extrabold text-gray-800">{value}</div>
    </div>
  );
}

// Put a ride into the right list for its status (newest first)
function placeRide(lists, ride) {
  if (!ride?.id) return lists;
  const strip = (arr) => arr.filter((r) => r.id !== ride.id);
  const next = { ...lists, incoming: strip(lists.incoming), active: strip(lists.active), history: strip(lists.history) };
  if (ride.status === "pending") next.incoming = [ride, ...next.incoming];
  else if (RIDE_ACTIVE.includes(ride.status)) next.active = [ride, ...next.active];
  else next.history = [ride, ...next.history].slice(0, 50);
  return next;
}

export default function RiderPortal() {
  const { t, n, date, dist } = useT(dict);
  const { user, refreshUser } = useAuth();
  const now = useNow(15000);
  const [state, setState] = useState({ status: "loading", rider: null, error: null });
  const [rides, setRides] = useState(EMPTY_RIDES);
  const [ridesKey, setRidesKey] = useState(0);
  const [tab, setTab] = useState("requests");
  const [busyId, setBusyId] = useState(null);
  const [availBusy, setAvailBusy] = useState(false);
  const [untilHours, setUntilHours] = useState("");
  usePageTitle(t("portal"));

  const loadProfile = useCallback(() => {
    return getMyRider()
      .then((data) => setState({ status: "ready", rider: data.rider || null, error: null }))
      .catch((err) => setState((s) => (s.status === "ready" ? s : { status: "error", rider: null, error: err })));
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const approved = state.status === "ready" && state.rider?.status === "approved";
  const reloadRides = useCallback(() => setRidesKey((k) => k + 1), []);

  useEffect(() => {
    if (!approved) return undefined;
    let cancelled = false;
    getRiderRides()
      .then((data) => {
        if (cancelled) return;
        setRides({
          status: "ready",
          incoming: data.incoming || [],
          active: data.active || [],
          history: data.history || [],
          error: null,
        });
      })
      .catch((err) => {
        if (!cancelled) setRides((r) => ({ ...r, status: r.status === "loading" ? "error" : r.status, error: err }));
      });
    return () => {
      cancelled = true;
    };
  }, [approved, ridesKey]);

  // Fallback refresh while the tab is visible (live updates normally arrive first)
  useEffect(() => {
    if (!approved) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") reloadRides();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") reloadRides();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [approved, reloadRides]);

  useChatEvent("ride:update", (data) => {
    if (data?.ride) setRides((r) => (r.status === "ready" ? placeRide(r, data.ride) : r));
  });
  // A new ride notification (or an admin decision): refresh everything
  useChatEvent("notification:new", () => {
    loadProfile();
    reloadRides();
  });

  // Session's riderStatus out of date (e.g. approved since login): refresh it for the navbar
  const stale = state.status === "ready" && (state.rider?.status || null) !== (user?.riderStatus ?? null);
  useEffect(() => {
    if (stale) refreshUser?.().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale]);

  if (state.status === "loading") return <Spinner />;

  if (state.status === "error") {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-brand-blue">{t("portal")}</h1>
        <p className="mt-3 text-gray-600">{t("loadFailed")}</p>
        <p className="mt-1 text-sm text-gray-500">{parseError(state.error).message}</p>
        <button
          type="button"
          onClick={() => {
            setState({ status: "loading", rider: null, error: null });
            loadProfile();
          }}
          className="btn-primary mt-6"
        >
          {t("common:tryAgain")}
        </button>
      </div>
    );
  }

  if (!approved) return <Navigate to="/riders/join" replace />;

  const rider = state.rider;
  const untilMs = rider.availableUntil ? new Date(rider.availableUntil).getTime() : null;
  const available = Boolean(rider.isAvailable) && (untilMs == null || untilMs > now);
  const incoming = rides.incoming.filter((r) => shownStatus(r, now) === "pending");
  const hasActive = rides.active.length > 0;

  const mergeRider = (r) => setState((s) => ({ ...s, rider: { ...s.rider, ...r } }));

  async function saveAvailability(isAvailable, hours) {
    const body = { isAvailable };
    if (isAvailable && hours) {
      // Stay safely inside the server's 24-hour limit
      const ms = Math.min(Number(hours) * 3600_000, 24 * 3600_000 - 60_000);
      body.availableUntil = new Date(Date.now() + ms).toISOString();
    }
    setAvailBusy(true);
    try {
      const data = await setRiderAvailability(body);
      mergeRider(data?.rider || { isAvailable, availableUntil: body.availableUntil || null });
      toast.success(isAvailable ? t("availableOnToast") : t("availableOffToast"));
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setAvailBusy(false);
    }
  }

  // Run a ride action; the server's reply (or a live update) moves the ride between lists
  async function act(ride, fn, okKey, fallbackStatus) {
    setBusyId(ride.id);
    try {
      const data = await fn();
      setRides((r) => placeRide(r, data?.ride || { ...ride, status: fallbackStatus }));
      if (okKey) toast.success(t(okKey));
      if (fallbackStatus === "completed") loadProfile(); // completedRides went up
      return true;
    } catch (err) {
      const s = err.response?.status;
      toast.error(s === 409 && fallbackStatus === "accepted" ? t("acceptConflict") : parseError(err).message);
      if (s === 409 || s === 404) reloadRides();
      return false;
    } finally {
      setBusyId(null);
    }
  }

  let statusLine;
  if (hasActive) statusLine = t("statusBusy");
  else if (available && untilMs) statusLine = t("statusOnUntil", { time: date(untilMs, CLOCK_FMT) });
  else if (available) statusLine = t("statusOn");
  else statusLine = t("statusOff");

  const tabs = [
    { key: "requests", label: t("tabRequests"), count: incoming.length },
    { key: "history", label: t("tabHistory") },
    { key: "profile", label: t("tabProfile") },
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-brand-red">
            <Bike size={16} aria-hidden="true" /> {t("portal")}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-brand-blue sm:text-3xl">{user?.name}</h1>
          <p className="mt-1 text-gray-500">
            {[
              t(`vehicle_${rider.vehicleType}`),
              rider.vehicleNumber,
              [rider.area, dist(rider.district)].filter(Boolean).join(", "),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>

      {/* Availability */}
      <section
        className={`mt-6 rounded-2xl border-2 p-5 shadow-sm ${available ? "border-green-500 bg-green-50" : "border-gray-200 bg-white"}`}
        aria-labelledby="available-label"
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <span id="available-label" className="text-lg font-bold text-gray-800">
              {t("availableNow")}
            </span>
            <p className={`mt-1 text-sm ${available ? "text-green-800" : "text-gray-500"}`} aria-live="polite">
              {statusLine}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={available}
            aria-labelledby="available-label"
            disabled={availBusy}
            onClick={() => saveAvailability(!available, untilHours)}
            className={`relative inline-flex h-9 w-16 shrink-0 items-center rounded-full transition disabled:opacity-60 ${
              available ? "bg-green-600" : "bg-gray-300"
            }`}
          >
            <span
              className={`inline-block h-7 w-7 transform rounded-full bg-white shadow transition ${
                available ? "translate-x-8" : "translate-x-1"
              }`}
            />
          </button>
        </div>
        <div className="mt-4 max-w-xs">
          <SelectField
            label={t("availableUntil")}
            value={untilHours}
            disabled={availBusy}
            onChange={(e) => {
              setUntilHours(e.target.value);
              if (available) saveAvailability(true, e.target.value);
            }}
          >
            <option value="">{t("untilNone")}</option>
            {UNTIL_HOURS.map((h) => (
              <option key={h} value={h}>
                {t("untilHours", { count: h })}
              </option>
            ))}
          </SelectField>
        </div>
      </section>

      <div className="mt-6 grid grid-cols-3 gap-3 sm:gap-4">
        <StatCard icon={CheckCircle2} label={t("statCompleted")} value={n(rider.completedRides || 0)} tone="text-green-700" />
        <StatCard icon={Inbox} label={t("statIncoming")} value={n(incoming.length)} tone="text-amber-700" />
        <StatCard icon={Navigation} label={t("statActive")} value={n(rides.active.length)} />
      </div>

      <section className="mt-6 flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <ShieldAlert size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <h2 className="font-semibold">{t("reminderTitle")}</h2>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li className="font-semibold">{t("reminder1")}</li>
            <li>{t("reminder2")}</li>
            <li>{t("reminder3")}</li>
          </ul>
        </div>
      </section>

      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-gray-200" role="tablist">
        {tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={tab === x.key}
            onClick={() => setTab(x.key)}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
              tab === x.key ? "border-brand-red text-brand-red" : "border-transparent text-gray-500 hover:text-brand-blue"
            }`}
          >
            {x.label}
            {x.count > 0 && <span className="ml-2 rounded-full bg-brand-red px-2 py-0.5 text-xs text-white">{n(x.count)}</span>}
          </button>
        ))}
      </div>

      {tab === "requests" && (
        <RequestsTab
          rides={rides}
          incoming={incoming}
          rider={rider}
          now={now}
          busyId={busyId}
          hasActive={hasActive}
          onRefresh={reloadRides}
          onAccept={(r) => act(r, () => acceptRide(r.id), "acceptedToast", "accepted")}
          onDecline={(r) => act(r, () => declineRide(r.id), "declinedToast", "declined")}
          onPickedUp={(r) => act(r, () => pickedUpRide(r.id), "pickedUpToast", "picked_up")}
          onComplete={(r) => act(r, () => completeRide(r.id), "completedToast", "completed")}
          onCancel={(r, reason) => act(r, () => cancelRide(r.id, reason), "cancelledToast", "cancelled")}
        />
      )}
      {tab === "history" && <HistoryTab rides={rides} />}
      {tab === "profile" && <ProfileForm key={rider.id} rider={rider} onSaved={mergeRider} />}
    </div>
  );
}

function ListState({ rides }) {
  if (rides.status === "loading") return <Spinner className="py-8" />;
  if (rides.status === "error") return <p className="mt-6 text-sm text-red-600">{parseError(rides.error).message}</p>;
  return null;
}

function RequestsTab({ rides, incoming, rider, now, busyId, hasActive, onRefresh, onAccept, onDecline, onPickedUp, onComplete, onCancel }) {
  const { t } = useT(dict);
  if (rides.status !== "ready") return <ListState rides={rides} />;

  return (
    <div className="mt-6 space-y-8">
      {rides.active.length > 0 && (
        <section aria-labelledby="active-title">
          <h2 id="active-title" className="flex items-center gap-2 text-lg font-bold text-brand-blue">
            <Navigation size={18} aria-hidden="true" /> {t("activeTitle")}
          </h2>
          <div className="mt-3 space-y-3">
            {rides.active.map((r) => (
              <ActiveRide
                key={r.id}
                ride={r}
                busy={busyId === r.id}
                onPickedUp={() => onPickedUp(r)}
                onComplete={() => onComplete(r)}
                onCancel={(reason) => onCancel(r, reason)}
              />
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="incoming-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="incoming-title" className="flex items-center gap-2 text-lg font-bold text-brand-blue">
            <Inbox size={18} aria-hidden="true" /> {t("incomingTitle")}
          </h2>
          <button type="button" onClick={onRefresh} className="btn-secondary px-3 py-2">
            <RefreshCw size={16} aria-hidden="true" /> {t("refresh")}
          </button>
        </div>
        {hasActive && incoming.length > 0 && (
          <p className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{t("finishActiveFirst")}</p>
        )}
        {incoming.length === 0 ? (
          <div className="mt-3 rounded-2xl bg-white p-8 text-center shadow-sm">
            <Inbox className="mx-auto text-gray-300" size={44} aria-hidden="true" />
            <p className="mt-3 font-semibold text-gray-800">{t("noIncoming")}</p>
            <p className="mt-1 text-sm text-gray-500">{t("noIncomingHint")}</p>
          </div>
        ) : (
          <ul className="mt-3 space-y-3">
            {incoming.map((r) => (
              <IncomingRide
                key={r.id}
                ride={r}
                rider={rider}
                now={now}
                busy={busyId === r.id}
                disabled={busyId !== null}
                blocked={hasActive}
                onAccept={() => onAccept(r)}
                onDecline={() => onDecline(r)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function IncomingRide({ ride, rider, now, busy, disabled, blocked, onAccept, onDecline }) {
  const { t, n, date } = useT(dict);
  const donor = ride.donor || {};
  const km = Number.isFinite(ride.distanceKm) ? ride.distanceKm : haversineKm(riderPoint(rider), pointOf(ride.pickup));
  const left = msLeft(ride, now);
  const min = left == null ? null : Math.ceil(left / 60000);

  return (
    <li className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold text-gray-800">
          <UserRound size={18} className="text-gray-400" aria-hidden="true" />
          {firstName(donor.name) || t("aDonor")}
          {donor.bloodGroup && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-brand-red">
              <Droplet size={12} aria-hidden="true" /> {donor.bloodGroup}
            </span>
          )}
        </p>
        {min != null && (
          <span className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            <Clock size={12} aria-hidden="true" /> {min <= 1 ? t("underMinuteLeft") : t("minLeft", { count: min })}
          </span>
        )}
      </div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="flex items-center gap-1 text-xs text-gray-500">
            <MapPin size={13} aria-hidden="true" /> {t("pickup")}
          </dt>
          <dd className="mt-0.5 break-words font-medium text-gray-800">{ride.pickup?.address || "—"}</dd>
          {km != null && (
            <dd className="text-xs text-gray-500">
              {t("fromBase", { km: n(km < 10 ? Math.round(km * 10) / 10 : Math.round(km)) })}
            </dd>
          )}
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-gray-500">
            <Hospital size={13} aria-hidden="true" /> {t("hospital")}
          </dt>
          <dd className="mt-0.5 font-medium text-gray-800">{hospitalText(ride.hospital) || "—"}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-gray-500">
            <Clock size={13} aria-hidden="true" /> {t("pickupTime")}
          </dt>
          <dd className="mt-0.5 font-medium text-gray-800">{isAsap(ride) ? t("asap") : date(ride.pickupAt, TIME_FMT)}</dd>
        </div>
        {ride.note && (
          <div>
            <dt className="text-xs text-gray-500">{t("donorNote")}</dt>
            <dd className="mt-0.5 whitespace-pre-line text-gray-700">{ride.note}</dd>
          </div>
        )}
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled || blocked}
          onClick={onAccept}
          className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60 sm:flex-none"
        >
          <Check size={16} aria-hidden="true" /> {busy ? t("working") : t("accept")}
        </button>
        <button type="button" disabled={disabled} onClick={onDecline} className="btn-secondary flex-1 sm:flex-none">
          <X size={16} aria-hidden="true" /> {t("decline")}
        </button>
      </div>
    </li>
  );
}

function ActiveRide({ ride, busy, onPickedUp, onComplete, onCancel }) {
  const { t, date } = useT(dict);
  const donor = ride.donor || {};
  const pickup = pickupTarget(ride.pickup);
  const hospital = hospitalTarget(ride.hospital);

  return (
    <article className="rounded-2xl border-2 border-brand-blue/20 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RideStatusChip status={ride.status} />
        <span className="text-xs text-gray-500">
          {t("pickupTime")}: {isAsap(ride) ? t("asap") : date(ride.pickupAt, TIME_FMT)}
        </span>
      </div>

      <div className="mt-4 flex items-start gap-3">
        <UserAvatar name={donor.name} src={donor.avatar} size="h-12 w-12 text-base" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-gray-800">
            {donor.name || t("aDonor")}
            {donor.bloodGroup && (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-brand-red">{donor.bloodGroup}</span>
            )}
          </p>
          {donor.phone && (
            <a href={`tel:${donor.phone}`} className="text-sm font-semibold text-brand-blue hover:underline">
              {donor.phone}
            </a>
          )}
          <div className="mt-2">
            <ContactButtons phone={donor.phone} name={donor.name} />
          </div>
        </div>
      </div>

      <ol className="mt-4 space-y-3 text-sm">
        <li className="rounded-xl bg-gray-50 p-3">
          <p className="flex items-center gap-1 text-xs text-gray-500">
            <MapPin size={13} aria-hidden="true" /> {t("pickup")}
          </p>
          <p className="mt-0.5 break-words font-medium text-gray-800">{ride.pickup?.address || "—"}</p>
          {pickup && (
            <a
              href={directionsUrl(null, pickup)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand-blue hover:underline"
            >
              <ExternalLink size={14} aria-hidden="true" /> {t("directionsPickup")}
            </a>
          )}
        </li>
        <li className="rounded-xl bg-gray-50 p-3">
          <p className="flex items-center gap-1 text-xs text-gray-500">
            <Hospital size={13} aria-hidden="true" /> {t("hospital")}
          </p>
          <p className="mt-0.5 font-medium text-gray-800">{hospitalText(ride.hospital) || "—"}</p>
          {hospital && (
            <a
              href={directionsUrl(pickup, hospital)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand-blue hover:underline"
            >
              <ExternalLink size={14} aria-hidden="true" /> {t("directionsHospital")}
            </a>
          )}
        </li>
        {ride.note && (
          <li className="rounded-xl bg-gray-50 p-3">
            <p className="text-xs text-gray-500">{t("donorNote")}</p>
            <p className="mt-0.5 whitespace-pre-line text-gray-700">{ride.note}</p>
          </li>
        )}
      </ol>

      <div className="mt-4">
        <FreeRideNotice compact />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {ride.status === "accepted" && (
          <button type="button" disabled={busy} onClick={onPickedUp} className="btn-primary flex-1 sm:flex-none">
            <UserRound size={16} aria-hidden="true" /> {busy ? t("working") : t("markPickedUp")}
          </button>
        )}
        {ride.status === "picked_up" && (
          <button
            type="button"
            disabled={busy}
            onClick={onComplete}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60 sm:flex-none"
          >
            <CheckCircle2 size={16} aria-hidden="true" /> {busy ? t("working") : t("markCompleted")}
          </button>
        )}
        <CancelRide busy={busy} onCancel={onCancel} />
      </div>
    </article>
  );
}

function HistoryTab({ rides }) {
  const { t, date } = useT(dict);
  if (rides.status !== "ready") return <ListState rides={rides} />;
  if (rides.history.length === 0) {
    return (
      <div className="mt-6 rounded-2xl bg-white p-10 text-center shadow-sm">
        <HistoryIcon className="mx-auto text-gray-300" size={44} aria-hidden="true" />
        <p className="mt-3 font-semibold text-gray-800">{t("noHistory")}</p>
        <p className="mt-1 text-sm text-gray-500">{t("noHistoryHint")}</p>
      </div>
    );
  }
  return (
    <ul className="mt-6 grid gap-3 md:grid-cols-2">
      {rides.history.map((r) => {
        const when = r.completedAt || r.cancelledAt || r.respondedAt || r.createdAt;
        return (
          <li key={r.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <RideStatusChip status={r.status} />
              <span className="text-xs text-gray-400">{date(when, TIME_FMT)}</span>
            </div>
            <p className="mt-2 font-semibold text-gray-800">
              {r.donor?.name || t("aDonor")}
              {r.donor?.bloodGroup ? ` · ${r.donor.bloodGroup}` : ""}
            </p>
            <p className="mt-0.5 text-sm text-gray-600">
              {[r.pickup?.address, hospitalText(r.hospital)].filter(Boolean).join(" → ")}
            </p>
            {r.status === "cancelled" && (
              <p className="mt-1 text-xs text-gray-500">
                {r.cancelledBy === "rider" ? t("histCancelledByYou") : r.cancelledBy === "donor" ? t("histCancelledByDonor") : t("histCancelledSystem")}
                {r.cancelReason ? ` – ${r.cancelReason}` : ""}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ProfileForm({ rider, onSaved }) {
  const { t, n, dist } = useT(dict);
  const initialPoint = riderPoint(rider);
  const [form, setForm] = useState(() => ({
    area: rider.area || "",
    division: divisionOfDistrict(rider.district) || "",
    district: rider.district || "",
    point: initialPoint,
    serviceRadiusKm: rider.serviceRadiusKm || 10,
    seats: rider.seats || 1,
    vehicleNumber: rider.vehicleNumber || "",
  }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const oneSeat = ONE_SEAT_VEHICLES.includes(rider.vehicleType);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const districts = form.division ? DIVISIONS[form.division] || [] : [];

  async function submit(e) {
    e.preventDefault();
    const found = {};
    if (!form.district) found.district = t("errDistrict");
    if (form.area.trim().length > 80) found.area = t("errArea");
    const plate = form.vehicleNumber.trim();
    if (plate && (plate.length < 2 || plate.length > 20)) found.vehicleNumber = t("errVehicleNumber");
    setErrors(found);
    if (Object.keys(found).length) return;

    const patch = {
      area: form.area.trim(),
      district: form.district,
      serviceRadiusKm: Number(form.serviceRadiusKm),
      seats: oneSeat ? 1 : Number(form.seats),
    };
    if (plate) patch.vehicleNumber = plate.toUpperCase();
    if (form.point) {
      patch.latitude = form.point.lat;
      patch.longitude = form.point.lng;
    } else if (initialPoint) {
      patch.clearLocation = true;
    }

    setSaving(true);
    try {
      const data = await updateMyRider(patch);
      onSaved(data?.rider || patch);
      toast.success(t("saved"));
    } catch (err) {
      const { message, fields } = parseError(err);
      setErrors(fields);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-6 max-w-2xl rounded-2xl bg-white p-5 shadow-sm sm:p-6">
      <h2 className="font-semibold text-brand-blue">{t("profileTitle")}</h2>
      <p className="mt-1 text-sm text-gray-500">{t("profileHint")}</p>
      <p className="mt-1 mb-5 text-xs text-gray-400">
        {t("readOnly", { vehicle: t(`vehicle_${rider.vehicleType}`), license: rider.licenseNo || "—" })}
      </p>

      <form onSubmit={submit} className="space-y-4" noValidate>
        <FormField
          label={t("vehicleNumber")}
          value={form.vehicleNumber}
          maxLength={20}
          onChange={(e) => set({ vehicleNumber: e.target.value })}
          error={errors.vehicleNumber}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label={t("division")} value={form.division} onChange={(e) => set({ division: e.target.value, district: "" })}>
            <option value="">{t("chooseDivision")}</option>
            {DIVISION_NAMES.map((d) => (
              <option key={d} value={d}>
                {dist(d)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("district")}
            value={form.district}
            disabled={!form.division}
            onChange={(e) => set({ district: e.target.value })}
            error={errors.district}
          >
            <option value="">{form.division ? t("chooseDistrict") : t("chooseDivisionFirst")}</option>
            {districts.map((d) => (
              <option key={d} value={d}>
                {dist(d)}
              </option>
            ))}
          </SelectField>
        </div>

        <FormField
          label={`${t("area")} ${t("optional")}`}
          value={form.area}
          maxLength={80}
          placeholder={t("areaPlaceholder")}
          onChange={(e) => set({ area: e.target.value })}
          error={errors.area}
        />

        <LocationPicker
          value={form.point}
          onChange={(p) => set({ point: p })}
          height={240}
          label={`${t("baseLocation")} ${t("optional")}`}
          hint={t("baseLocationHint")}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">{t("radius")}</span>
            <input
              type="range"
              min={1}
              max={50}
              step={1}
              value={form.serviceRadiusKm}
              onChange={(e) => set({ serviceRadiusKm: Number(e.target.value) })}
              className="mt-3 w-full accent-brand-red"
            />
            <span className="mt-1 block text-sm font-semibold text-gray-800">{t("radiusValue", { km: n(form.serviceRadiusKm) })}</span>
          </label>
          <SelectField
            label={t("seatsLabel")}
            value={oneSeat ? 1 : form.seats}
            disabled={oneSeat}
            onChange={(e) => set({ seats: Number(e.target.value) })}
            hint={oneSeat ? t("seatsOneHint") : undefined}
          >
            {[1, 2, 3, 4].map((s) => (
              <option key={s} value={s}>
                {t("seats", { count: s })}
              </option>
            ))}
          </SelectField>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? t("saving") : t("saveProfile")}
          </button>
          <Link to="/complaints" className="text-sm font-semibold text-gray-500 hover:underline">
            {t("reportProblem")}
          </Link>
        </div>
      </form>
    </section>
  );
}
