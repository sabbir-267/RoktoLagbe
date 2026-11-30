import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  Bike, Crosshair, Loader2, MapPin, Search, Clock, ArrowLeft, Hospital, Map as MapIcon, CheckCircle2, AlertTriangle, Star,
} from "lucide-react";
import { useChatEvent } from "../../context/MessagesContext";
import {
  getMyRides, getAvailableRiders, requestRide, cancelRide, RIDE_OPEN,
} from "../../services/riders";
import { parseError } from "../../utils/errors";
import { geoProblem, geoErrorKey, roundPoint } from "../map/geo";
import { reverseGeocode } from "../map/nominatim";
import LocationPicker from "../map/LocationPicker";
import UserAvatar from "../UserAvatar";
import useT from "../../i18n/useT";
import dict from "../../i18n/riders";
import mapDict from "../../i18n/map";
import { FreeRideNotice, RideStatusChip, ContactButtons, CancelRide } from "./RideBits";
import { useNow, msLeft, shownStatus, hospitalText, isAsap, toLocalInput } from "./rideHelpers";

const MAX_AHEAD_MS = 2 * 24 * 60 * 60 * 1000;
const TIME_FMT = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
// Read the clock only when the donor presses a button
const currentTime = () => Date.now();

// "Need a free ride?" card for a donor who accepted this request
export default function DonorRideCard({ requestId }) {
  const { t } = useT(dict);
  const now = useNow(15000);
  const [loaded, setLoaded] = useState({ key: null, rides: [], hidden: false });
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMyRides(requestId)
      .then((data) => {
        if (!cancelled) setLoaded({ key: requestId, rides: data?.rides || [], hidden: false });
      })
      .catch((err) => {
        if (cancelled) return;
        const s = err.response?.status;
        setLoaded({ key: requestId, rides: [], hidden: s === 403 || s === 404 });
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  const upsert = useCallback(
    (ride) => {
      if (!ride?.id || String(ride.bloodRequestId) !== String(requestId)) return;
      setLoaded((l) => {
        const rest = l.rides.filter((r) => r.id !== ride.id);
        const exists = rest.length !== l.rides.length;
        // Keep newest first: a known ride stays where it was, a new one goes on top
        const rides = exists ? l.rides.map((r) => (r.id === ride.id ? ride : r)) : [ride, ...l.rides];
        return { ...l, rides };
      });
    },
    [requestId]
  );

  useChatEvent("ride:update", (data) => upsert(data?.ride));

  if (loaded.key !== requestId) {
    return (
      <section className="rounded-2xl bg-white p-6 shadow-sm">
        <Loader2 size={20} className="animate-spin text-gray-400" aria-label={t("loading")} />
      </section>
    );
  }
  if (loaded.hidden) return null;

  const latest = loaded.rides[0] || null;
  const status = latest ? shownStatus(latest, now) : "";
  const isOpen = RIDE_OPEN.includes(status);

  async function onCancel(reason) {
    setBusy(true);
    try {
      const data = await cancelRide(latest.id, reason);
      upsert(data?.ride || { ...latest, status: "cancelled", cancelledBy: "donor" });
      toast.success(t("cancelledToast"));
      return true;
    } catch (err) {
      toast.error(parseError(err).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (isOpen) {
    body = <OpenRide ride={latest} status={status} now={now} busy={busy} onCancel={onCancel} />;
  } else if (finding) {
    body = (
      <RideFinder
        requestId={requestId}
        now={now}
        onBack={() => setFinding(false)}
        onRequested={(ride) => {
          upsert(ride);
          setFinding(false);
        }}
      />
    );
  } else if (latest) {
    body = <ClosedRide ride={latest} status={status} onAgain={() => setFinding(true)} />;
  } else {
    body = (
      <>
        <p className="mt-1 text-sm text-gray-600">{t("rideIntro")}</p>
        <div className="mt-4">
          <FreeRideNotice />
        </div>
        <button type="button" onClick={() => setFinding(true)} className="btn-primary mt-4 w-full sm:w-auto">
          <Bike size={16} aria-hidden="true" /> {t("findRider")}
        </button>
      </>
    );
  }

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm" aria-labelledby="ride-card-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ride-card-title" className="flex items-center gap-2 font-semibold text-brand-blue">
          <Bike size={18} aria-hidden="true" />
          {t("rideTitle")}
        </h2>
        {latest && <RideStatusChip status={status} />}
      </div>
      <div aria-live="polite">{body}</div>
    </section>
  );
}

// ---- Pending / accepted / picked up ----

function OpenRide({ ride, status, now, busy, onCancel }) {
  const { t, date } = useT(dict);
  const rider = ride.rider || {};

  if (status === "pending") {
    const left = msLeft(ride, now);
    return (
      <div className="mt-3 space-y-4">
        <div className="flex items-start gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <Loader2 size={20} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
          <div>
            <p className="font-semibold">{t("waitingTitle")}</p>
            <p className="mt-0.5">
              {t("waitingBody", { rider: riderLabel(rider, t) })}
            </p>
            {left != null && (
              <p className="mt-1 flex items-center gap-1 font-semibold">
                <Clock size={14} aria-hidden="true" /> {timeLeft(left, t)}
              </p>
            )}
          </div>
        </div>
        <RideSummary ride={ride} />
        <div className="flex flex-wrap gap-3">
          <CancelRide busy={busy} onCancel={onCancel} label={t("cancelRequest")} />
        </div>
      </div>
    );
  }

  // accepted / picked_up: the rider's contact is now visible
  return (
    <div className="mt-3 space-y-4">
      <p className="text-sm font-semibold text-gray-800">
        {status === "picked_up" ? t("pickedUpTitle") : t("acceptedTitle")}
      </p>
      <div className="flex items-start gap-3 rounded-xl border border-gray-100 bg-surface p-4">
        <UserAvatar name={rider.name} src={rider.avatar} size="h-12 w-12 text-base" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-gray-500">{t("yourRider")}</p>
          <p className="font-semibold text-gray-800">{rider.name || riderLabel(rider, t)}</p>
          <p className="mt-0.5 text-sm text-gray-600">
            {[
              rider.vehicleType ? t(`vehicle_${rider.vehicleType}`) : null,
              rider.vehicleNumber ? t("plate", { no: rider.vehicleNumber }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {rider.completedRides > 0 && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-gray-500">
              <Star size={12} aria-hidden="true" /> {t("freeRides", { count: rider.completedRides })}
            </p>
          )}
          {rider.phone && (
            <p className="mt-1 text-sm">
              <a href={`tel:${rider.phone}`} className="font-semibold text-brand-blue hover:underline">
                {rider.phone}
              </a>
            </p>
          )}
          <div className="mt-3">
            <ContactButtons phone={rider.phone} name={rider.name} />
          </div>
        </div>
      </div>
      <RideSummary ride={ride} />
      <FreeRideNotice />
      {ride.acceptedAt && (
        <p className="text-xs text-gray-400">{t("acceptedAt", { time: date(ride.acceptedAt, TIME_FMT) })}</p>
      )}
      <div className="flex flex-wrap gap-3">
        <CancelRide busy={busy} onCancel={onCancel} />
      </div>
    </div>
  );
}

function RideSummary({ ride }) {
  const { t, date } = useT(dict);
  return (
    <dl className="grid gap-3 rounded-xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
      <div>
        <dt className="flex items-center gap-1 text-xs text-gray-500">
          <MapPin size={13} aria-hidden="true" /> {t("pickup")}
        </dt>
        <dd className="mt-0.5 break-words font-medium text-gray-800">{ride.pickup?.address || "—"}</dd>
      </div>
      <div>
        <dt className="flex items-center gap-1 text-xs text-gray-500">
          <Clock size={13} aria-hidden="true" /> {t("pickupTime")}
        </dt>
        <dd className="mt-0.5 font-medium text-gray-800">{isAsap(ride) ? t("asap") : date(ride.pickupAt, TIME_FMT)}</dd>
      </div>
      {ride.hospital && hospitalText(ride.hospital) && (
        <div className="sm:col-span-2">
          <dt className="flex items-center gap-1 text-xs text-gray-500">
            <Hospital size={13} aria-hidden="true" /> {t("hospital")}
          </dt>
          <dd className="mt-0.5 font-medium text-gray-800">{hospitalText(ride.hospital)}</dd>
        </div>
      )}
      {ride.note && (
        <div className="sm:col-span-2">
          <dt className="text-xs text-gray-500">{t("yourNote")}</dt>
          <dd className="mt-0.5 whitespace-pre-line text-gray-700">{ride.note}</dd>
        </div>
      )}
    </dl>
  );
}

// ---- Declined / expired / cancelled / completed ----

function ClosedRide({ ride, status, onAgain }) {
  const { t } = useT(dict);
  const done = status === "completed";
  let text = "";
  if (status === "declined") text = t("declinedBody");
  else if (status === "expired") text = t("expiredBody");
  else if (status === "cancelled") {
    text =
      ride.cancelledBy === "rider" ? t("cancelledByRider") : ride.cancelledBy === "donor" ? t("cancelledByYou") : t("cancelledBySystem");
  } else if (done) text = t("completedBody");

  return (
    <div className="mt-3 space-y-4">
      <div
        className={`flex items-start gap-3 rounded-xl p-4 text-sm ${
          done ? "bg-green-50 text-green-900" : "bg-gray-50 text-gray-700"
        }`}
      >
        {done ? (
          <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-green-600" aria-hidden="true" />
        ) : (
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
        )}
        <div>
          <p className="font-semibold">{t(`closedTitle_${status}`)}</p>
          {text && <p className="mt-0.5">{text}</p>}
          {status === "cancelled" && ride.cancelReason && (
            <p className="mt-1 text-xs text-gray-500">{t("reasonLabel", { reason: ride.cancelReason })}</p>
          )}
        </div>
      </div>
      <button type="button" onClick={onAgain} className={done ? "btn-secondary" : "btn-primary"}>
        <Bike size={16} aria-hidden="true" /> {done ? t("needAnother") : t("chooseAnother")}
      </button>
    </div>
  );
}

// ---- Pickup form + rider list ----

function RideFinder({ requestId, now, onBack, onRequested }) {
  const { t, n, lang } = useT(dict);
  const { t: tm } = useT(mapDict);
  const [address, setAddress] = useState("");
  const [point, setPoint] = useState(null);
  const [showMap, setShowMap] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoMsg, setGeoMsg] = useState("");
  const [when, setWhen] = useState("now");
  const [later, setLater] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const [result, setResult] = useState({ status: "idle", riders: [], error: null });
  const [requestingId, setRequestingId] = useState(null);

  // Fill the address from a point, unless the donor already typed one
  const fillAddress = useCallback(
    (p) => {
      reverseGeocode(p, lang).then((text) => {
        if (text) setAddress((a) => (a.trim() ? a : text.slice(0, 200)));
      });
    },
    [lang]
  );

  function locateMe() {
    const problem = geoProblem();
    if (problem) {
      setGeoMsg(tm(problem === "insecure" ? "geoInsecure" : "geoUnsupported"));
      return;
    }
    setGeoMsg("");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const p = roundPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setPoint(p);
        fillAddress(p);
      },
      (err) => {
        setLocating(false);
        setGeoMsg(tm(geoErrorKey(err)));
      },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 }
    );
  }

  async function search() {
    setResult((r) => ({ ...r, status: "loading", error: null }));
    try {
      const params = { requestId };
      if (point) {
        params.lat = point.lat;
        params.lng = point.lng;
      }
      const data = await getAvailableRiders(params);
      setResult({ status: "ready", riders: data?.riders || [], error: null });
    } catch (err) {
      setResult({ status: "error", riders: [], error: err });
    }
  }

  function check(nowMs) {
    const er = {};
    const a = address.trim();
    if (a.length < 2 || a.length > 200) er.address = t("errAddress");
    if (when === "later") {
      const at = later ? new Date(later).getTime() : NaN;
      if (!Number.isFinite(at) || at < nowMs - 60000 || at > nowMs + MAX_AHEAD_MS) er.pickupAt = t("errTime");
    }
    return er;
  }

  async function ask(rider) {
    const er = check(currentTime());
    setErrors(er);
    if (Object.keys(er).length) {
      toast.error(t("fixErrors"));
      return;
    }
    const pickup = { address: address.trim() };
    if (point) {
      pickup.lat = point.lat;
      pickup.lng = point.lng;
    }
    const body = { requestId, riderId: rider.riderId, pickup };
    if (when === "later") body.pickupAt = new Date(later).toISOString();
    if (note.trim()) body.note = note.trim();

    setRequestingId(rider.riderId);
    try {
      const data = await requestRide(body);
      toast.success(t("requestedToast"));
      onRequested(data.ride);
    } catch (err) {
      const { message, fields } = parseError(err);
      const s = err.response?.status;
      setErrors({
        address: fields["pickup.address"] || fields.pickup,
        pickupAt: fields.pickupAt,
        note: fields.note,
      });
      toast.error(message);
      // The rider may have gone offline or taken another ride: refresh the list
      if (s === 409 || s === 404) search();
    } finally {
      setRequestingId(null);
    }
  }

  const minLocal = toLocalInput(now);
  const maxLocal = toLocalInput(now + MAX_AHEAD_MS);

  return (
    <div className="mt-3 space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 text-sm font-semibold text-brand-blue hover:underline"
      >
        <ArrowLeft size={16} aria-hidden="true" /> {t("back")}
      </button>

      <FreeRideNotice compact />

      <fieldset className="space-y-3">
        <legend className="font-semibold text-gray-800">{t("pickupTitle")}</legend>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={locateMe}
            disabled={locating}
            className="inline-flex items-center gap-2 rounded-lg border border-brand-blue/30 bg-white px-3 py-2 text-sm font-semibold text-brand-blue transition hover:bg-blue-50 disabled:opacity-60"
          >
            {locating ? <Loader2 size={16} className="animate-spin" /> : <Crosshair size={16} />}
            {locating ? tm("locating") : tm("useMyLocation")}
          </button>
          <button
            type="button"
            onClick={() => setShowMap((s) => !s)}
            aria-expanded={showMap}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
          >
            <MapIcon size={16} aria-hidden="true" /> {showMap ? t("hideMap") : t("pickOnMap")}
          </button>
        </div>
        {geoMsg && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            {geoMsg}
          </p>
        )}
        {point && !showMap && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-green-700">
            <MapPin size={14} aria-hidden="true" /> {t("locationSet")}
            <button type="button" onClick={() => setPoint(null)} className="font-semibold text-gray-500 underline">
              {t("clearLocation")}
            </button>
          </p>
        )}
        {showMap && (
          <LocationPicker
            value={point}
            height={240}
            onChange={(p) => {
              setPoint(p);
              if (p) fillAddress(p);
            }}
          />
        )}
        <label className="block">
          <span className="text-sm font-medium text-gray-700">{t("pickupAddress")}</span>
          <textarea
            rows={2}
            value={address}
            maxLength={200}
            onChange={(e) => {
              setAddress(e.target.value);
              setErrors((er) => ({ ...er, address: undefined }));
            }}
            placeholder={t("pickupPlaceholder")}
            aria-invalid={!!errors.address}
            className={`mt-1 w-full rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition focus:ring-2 ${
              errors.address ? "border-red-400 focus:ring-red-200" : "border-gray-300 focus:border-brand-blue focus:ring-blue-200"
            }`}
          />
          {errors.address && <span className="mt-1 block text-xs text-red-600">{errors.address}</span>}
        </label>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium text-gray-700">{t("whenTitle")}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {["now", "later"].map((w) => (
            <label
              key={w}
              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                when === w ? "border-brand-red bg-red-50 text-brand-red" : "border-gray-300 bg-white text-gray-700"
              }`}
            >
              <input
                type="radio"
                name="ride-when"
                value={w}
                checked={when === w}
                onChange={() => {
                  setWhen(w);
                  setErrors((er) => ({ ...er, pickupAt: undefined }));
                }}
                className="accent-brand-red"
              />
              {w === "now" ? t("whenNow") : t("whenLater")}
            </label>
          ))}
        </div>
        {when === "later" && (
          <label className="mt-3 block max-w-xs">
            <span className="text-sm font-medium text-gray-700">{t("pickupTime")}</span>
            <input
              type="datetime-local"
              value={later}
              min={minLocal}
              max={maxLocal}
              onChange={(e) => {
                setLater(e.target.value);
                setErrors((er) => ({ ...er, pickupAt: undefined }));
              }}
              aria-invalid={!!errors.pickupAt}
              className={`mt-1 w-full rounded-lg border bg-white px-3 py-2.5 text-sm outline-none transition focus:ring-2 ${
                errors.pickupAt ? "border-red-400 focus:ring-red-200" : "border-gray-300 focus:border-brand-blue focus:ring-blue-200"
              }`}
            />
            {errors.pickupAt ? (
              <span className="mt-1 block text-xs text-red-600">{errors.pickupAt}</span>
            ) : (
              <span className="mt-1 block text-xs text-gray-400">{t("whenHint")}</span>
            )}
          </label>
        )}
      </fieldset>

      <label className="block">
        <span className="text-sm font-medium text-gray-700">{t("noteLabel")}</span>
        <textarea
          rows={2}
          value={note}
          maxLength={300}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("notePlaceholder")}
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
        <span className="mt-1 block text-right text-xs text-gray-400">
          {n(note.length)}/{n(300)}
        </span>
      </label>

      <button
        type="button"
        onClick={search}
        disabled={result.status === "loading"}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-blue px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60 sm:w-auto"
      >
        {result.status === "loading" ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
        {result.status === "loading" ? t("searching") : result.status === "ready" ? t("searchAgain") : t("searchRiders")}
      </button>

      {result.status === "error" && (
        <p role="alert" className="text-sm text-red-600">
          {parseError(result.error).message}
        </p>
      )}

      {result.status === "ready" &&
        (result.riders.length === 0 ? (
          <div className="rounded-xl bg-gray-50 p-5 text-center text-sm">
            <Bike className="mx-auto text-gray-300" size={36} aria-hidden="true" />
            <p className="mt-2 font-semibold text-gray-800">{t("noRiders")}</p>
            <p className="mt-1 text-gray-500">{t("noRidersHint")}</p>
          </div>
        ) : (
          <div>
            <p className="text-sm text-gray-500">{t("ridersFound", { count: result.riders.length })}</p>
            <ul className="mt-2 space-y-2">
              {result.riders.map((r) => (
                <li
                  key={r.riderId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-100 bg-white p-3 shadow-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-brand-blue">
                      <Bike size={20} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-800">{riderCardLine(r, t, n)}</p>
                      <p className="text-xs text-gray-500">
                        {[
                          riderLabel(r, t),
                          r.seats > 1 ? t("seats", { count: r.seats }) : null,
                          [r.area, r.district].filter(Boolean).join(", ") || null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={requestingId !== null}
                    onClick={() => ask(r)}
                    className="btn-primary w-full px-4 py-2 sm:w-auto"
                  >
                    {requestingId === r.riderId ? t("requesting") : t("requestRide")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  );
}

// "Motorbike · 2.3 km away · 12 free rides"
function riderCardLine(r, t, n) {
  const parts = [r.vehicleType ? t(`vehicle_${r.vehicleType}`) : null];
  if (r.distanceKm != null && Number.isFinite(Number(r.distanceKm))) {
    const km = Number(r.distanceKm);
    parts.push(t("kmAway", { km: n(km < 10 ? Math.round(km * 10) / 10 : Math.round(km)) }));
  }
  parts.push(t("freeRides", { count: Number(r.completedRides) || 0 }));
  return parts.filter(Boolean).join(" · ");
}

// "Rider R."
function riderLabel(r, t) {
  return r?.firstNameInitial ? t("riderInitial", { initial: r.firstNameInitial }) : t("theRider");
}

function timeLeft(ms, t) {
  const min = Math.ceil(ms / 60000);
  return min <= 1 ? t("underMinuteLeft") : t("minLeft", { count: min });
}
