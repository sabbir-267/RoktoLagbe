import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Bike, Clock, CheckCircle2, XCircle, PauseCircle, MapPin, PhoneCall, HeartHandshake } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import useT from "../../i18n/useT";
import dict from "../../i18n/riders";
import usePageTitle from "../../hooks/usePageTitle";
import { parseError } from "../../utils/errors";
import { DIVISIONS, DIVISION_NAMES, divisionOfDistrict } from "../../data/bangladesh";
import {
  applyRider,
  getMyRider,
  VEHICLE_TYPES,
  LICENSED_VEHICLES,
  ONE_SEAT_VEHICLES,
  RIDER_STATUS_CHIP,
} from "../../services/riders";
import { riderPoint } from "../../components/ride/rideHelpers";
import { FreeRideNotice } from "../../components/ride/RideBits";
import LocationPicker from "../../components/map/LocationPicker";
import FormField from "../../components/FormField";
import SelectField from "../../components/SelectField";
import Spinner from "../../components/Spinner";

const PLATE_RE = /^.{2,20}$/;
const LICENSE_RE = /^.{3,30}$/;

const STATUS_CARD = {
  pending: { icon: Clock, cls: "border-amber-200 bg-amber-50", iconCls: "text-amber-600" },
  approved: { icon: CheckCircle2, cls: "border-green-200 bg-green-50", iconCls: "text-green-600" },
  rejected: { icon: XCircle, cls: "border-red-200 bg-red-50", iconCls: "text-brand-red" },
  suspended: { icon: PauseCircle, cls: "border-gray-200 bg-gray-50", iconCls: "text-gray-500" },
};

// /riders/join – explanation + application form, or the application status
export default function RiderJoin() {
  const { t } = useT(dict);
  const { user, refreshUser } = useAuth();
  const [res, setRes] = useState({ status: "loading", rider: null });
  const [reapply, setReapply] = useState(false);
  usePageTitle(t("joinTitle"));

  useEffect(() => {
    let cancelled = false;
    getMyRider()
      .then((data) => !cancelled && setRes({ status: "ready", rider: data.rider || null }))
      .catch(() => !cancelled && setRes({ status: "error", rider: null }));
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the session's riderStatus (navbar link, portal access) in step with the application
  const stale = res.status === "ready" && (res.rider?.status || null) !== (user?.riderStatus ?? null);
  useEffect(() => {
    if (stale) refreshUser?.().catch(() => {});
    // refreshUser is a new function on every render; only react to the flag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale]);

  let body;
  if (res.status === "loading") {
    body = <Spinner />;
  } else if (res.status === "error") {
    body = <p className="mt-6 text-sm text-red-600">{t("common:serverDown")}</p>;
  } else if (res.rider && !(res.rider.status === "rejected" && reapply)) {
    body = <ApplicationStatus rider={res.rider} onReapply={() => setReapply(true)} />;
  } else if (user?.needsPhone) {
    body = (
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900">
        <span>{t("addPhoneHint")}</span>
        <Link
          to="/add-phone"
          state={{ from: "/riders/join" }}
          className="rounded-lg bg-brand-blue px-4 py-2 font-semibold text-white transition hover:opacity-90"
        >
          {t("addPhone")}
        </Link>
      </div>
    );
  } else {
    body = (
      <ApplicationForm
        previous={res.rider}
        onApplied={(rider) => {
          setReapply(false);
          setRes({ status: "ready", rider });
          refreshUser?.().catch(() => {});
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    );
  }

  const showIntro = res.status !== "ready" || !res.rider || reapply;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="flex items-center gap-2 text-3xl font-bold text-brand-blue">
        <Bike size={28} aria-hidden="true" /> {t("joinTitle")}
      </h1>
      <p className="mt-2 text-gray-600">{t("joinIntro")}</p>

      {showIntro && (
        <>
          <ol className="mt-6 grid gap-3 sm:grid-cols-3">
            {[
              { icon: HeartHandshake, title: t("how1Title"), body: t("how1Body") },
              { icon: PhoneCall, title: t("how2Title"), body: t("how2Body") },
              { icon: MapPin, title: t("how3Title"), body: t("how3Body") },
            ].map(({ icon: Icon, title, body: text }, i) => (
              <li key={title} className="card p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-brand-blue">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-red text-xs text-white">{i + 1}</span>
                  <Icon size={16} aria-hidden="true" /> {title}
                </div>
                <p className="mt-2 text-sm text-gray-600">{text}</p>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <FreeRideNotice />
          </div>
        </>
      )}
      {body}
    </div>
  );
}

function ApplicationStatus({ rider, onReapply }) {
  const { t, date, dist } = useT(dict);
  const card = STATUS_CARD[rider.status] || STATUS_CARD.pending;
  const Icon = card.icon;

  return (
    <section className={`mt-6 rounded-2xl border p-6 ${card.cls}`} aria-labelledby="application-title">
      <div className="flex items-start gap-3">
        <Icon size={28} className={`shrink-0 ${card.iconCls}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="application-title" className="text-lg font-bold text-gray-800">
              {t(`${rider.status}Title`)}
            </h2>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${RIDER_STATUS_CHIP[rider.status] || ""}`}>
              {t(`app_${rider.status}`)}
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-700">{t(`${rider.status}Body`)}</p>

          {rider.reviewNote && (rider.status === "rejected" || rider.status === "suspended") && (
            <div className="mt-3 rounded-xl border-l-4 border-brand-blue bg-white p-3 text-sm">
              <div className="text-xs font-semibold text-brand-blue">{t("reviewNote")}</div>
              <p className="mt-1 whitespace-pre-wrap text-gray-700">{rider.reviewNote}</p>
            </div>
          )}

          <dl className="mt-4 grid gap-x-6 gap-y-2 rounded-xl bg-white/70 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-gray-500">{t("vehicleType")}</dt>
              <dd className="font-medium text-gray-800">{t(`vehicle_${rider.vehicleType}`)}</dd>
            </div>
            {rider.vehicleNumber && (
              <div>
                <dt className="text-xs text-gray-500">{t("vehicleNumber")}</dt>
                <dd className="font-medium text-gray-800">{rider.vehicleNumber}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-gray-500">{t("district")}</dt>
              <dd className="font-medium text-gray-800">{[rider.area, dist(rider.district)].filter(Boolean).join(", ")}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">{t("radius")}</dt>
              <dd className="font-medium text-gray-800">{t("radiusValue", { km: rider.serviceRadiusKm ?? 10 })}</dd>
            </div>
          </dl>
          {rider.createdAt && <p className="mt-2 text-xs text-gray-500">{t("appliedOn", { date: date(rider.createdAt) })}</p>}

          {rider.status === "approved" && (
            <Link to="/rider-portal" className="btn-primary mt-4">
              {t("portalCta")}
            </Link>
          )}
          {rider.status === "rejected" && (
            <button type="button" onClick={onReapply} className="btn-primary mt-4">
              {t("reapply")}
            </button>
          )}
          {rider.status === "suspended" && (
            <Link to="/complaints" className="btn-secondary mt-4">
              {t("reportProblem")}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function ApplicationForm({ previous, onApplied }) {
  const { t, n, dist } = useT(dict);
  const [form, setForm] = useState(() => ({
    vehicleType: previous?.vehicleType || "",
    vehicleNumber: previous?.vehicleNumber || "",
    licenseNo: previous?.licenseNo || "",
    division: previous?.district ? divisionOfDistrict(previous.district) || "" : "",
    district: previous?.district || "",
    area: previous?.area || "",
    point: riderPoint(previous),
    serviceRadiusKm: previous?.serviceRadiusKm || 10,
    seats: previous?.seats || 1,
    consent: false,
  }));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const licensed = LICENSED_VEHICLES.includes(form.vehicleType);
  const oneSeat = ONE_SEAT_VEHICLES.includes(form.vehicleType);

  const update = (patch, ...clearKeys) => {
    setForm((f) => ({ ...f, ...patch }));
    if (clearKeys.length) {
      setErrors((er) => {
        const next = { ...er };
        clearKeys.forEach((k) => delete next[k]);
        return next;
      });
    }
  };

  function check() {
    const er = {};
    if (!VEHICLE_TYPES.includes(form.vehicleType)) er.vehicleType = t("errVehicle");
    const plate = form.vehicleNumber.trim();
    if (licensed ? !PLATE_RE.test(plate) : plate && !PLATE_RE.test(plate)) er.vehicleNumber = t("errVehicleNumber");
    const lic = form.licenseNo.trim();
    if (licensed ? !LICENSE_RE.test(lic) : lic && !LICENSE_RE.test(lic)) er.licenseNo = t("errLicense");
    if (!form.division) er.division = t("errDivision");
    if (!form.district) er.district = t("errDistrict");
    if (form.area.trim().length > 80) er.area = t("errArea");
    if (!form.consent) er.consent = t("errConsent");
    return er;
  }

  async function submit(e) {
    e.preventDefault();
    const er = check();
    setErrors(er);
    if (Object.keys(er).length) {
      toast.error(t("fixErrors"));
      return;
    }
    const body = {
      vehicleType: form.vehicleType,
      district: form.district,
      serviceRadiusKm: Number(form.serviceRadiusKm),
      seats: oneSeat ? 1 : Number(form.seats),
    };
    if (form.vehicleNumber.trim()) body.vehicleNumber = form.vehicleNumber.trim().toUpperCase();
    if (form.licenseNo.trim()) body.licenseNo = form.licenseNo.trim();
    if (form.area.trim()) body.area = form.area.trim();
    if (form.point) {
      body.latitude = form.point.lat;
      body.longitude = form.point.lng;
    }

    setBusy(true);
    try {
      const data = await applyRider(body);
      toast.success(t("appliedToast"));
      onApplied(data.rider);
    } catch (err) {
      const { message, fields } = parseError(err);
      setErrors(fields);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  const districts = form.division ? DIVISIONS[form.division] || [] : [];

  return (
    <form onSubmit={submit} noValidate className="card mt-6 space-y-5 p-5 sm:p-8">
      <h2 className="text-lg font-bold text-gray-800">{t("formTitle")}</h2>
      {previous?.status === "rejected" && previous.reviewNote && (
        <div className="rounded-xl border-l-4 border-brand-red bg-red-50 p-3 text-sm">
          <div className="text-xs font-semibold text-brand-red">{t("reviewNote")}</div>
          <p className="mt-1 whitespace-pre-wrap text-gray-700">{previous.reviewNote}</p>
        </div>
      )}

      <fieldset>
        <legend className="text-sm font-medium text-gray-700">{t("vehicleType")}</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {VEHICLE_TYPES.map((v) => (
            <label
              key={v}
              className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                form.vehicleType === v ? "border-brand-red bg-red-50 font-semibold text-brand-red" : "border-gray-300 bg-white text-gray-700"
              }`}
            >
              <input
                type="radio"
                name="vehicleType"
                value={v}
                checked={form.vehicleType === v}
                onChange={() =>
                  update(
                    { vehicleType: v, seats: ONE_SEAT_VEHICLES.includes(v) ? 1 : form.seats },
                    "vehicleType",
                    "vehicleNumber",
                    "licenseNo"
                  )
                }
                className="accent-brand-red"
              />
              {t(`vehicle_${v}`)}
            </label>
          ))}
        </div>
        {errors.vehicleType && <p className="mt-1 text-xs text-red-600">{errors.vehicleType}</p>}
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField
          label={licensed ? t("vehicleNumber") : `${t("vehicleNumber")} ${t("optional")}`}
          value={form.vehicleNumber}
          onChange={(e) => update({ vehicleNumber: e.target.value }, "vehicleNumber")}
          maxLength={20}
          autoComplete="off"
          placeholder={t("vehicleNumberPlaceholder")}
          error={errors.vehicleNumber}
        />
        <FormField
          label={licensed ? t("licenseNo") : `${t("licenseNo")} ${t("optional")}`}
          value={form.licenseNo}
          onChange={(e) => update({ licenseNo: e.target.value }, "licenseNo")}
          maxLength={30}
          autoComplete="off"
          hint={t("licenseHint")}
          error={errors.licenseNo}
        />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          label={t("division")}
          value={form.division}
          onChange={(e) => update({ division: e.target.value, district: "" }, "division", "district")}
          error={errors.division}
        >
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
          onChange={(e) => update({ district: e.target.value }, "district")}
          disabled={!form.division}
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
        onChange={(e) => update({ area: e.target.value }, "area")}
        maxLength={80}
        placeholder={t("areaPlaceholder")}
        error={errors.area}
      />

      <LocationPicker
        value={form.point}
        onChange={(p) => update({ point: p })}
        height={240}
        label={`${t("baseLocation")} ${t("optional")}`}
        hint={t("baseLocationHint")}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium text-gray-700">{t("radius")}</span>
          <input
            type="range"
            min={1}
            max={50}
            step={1}
            value={form.serviceRadiusKm}
            onChange={(e) => update({ serviceRadiusKm: Number(e.target.value) })}
            className="mt-3 w-full accent-brand-red"
          />
          <span className="mt-1 block text-sm font-semibold text-gray-800">{t("radiusValue", { km: n(form.serviceRadiusKm) })}</span>
        </label>
        <SelectField
          label={t("seatsLabel")}
          value={oneSeat ? 1 : form.seats}
          disabled={oneSeat}
          onChange={(e) => update({ seats: Number(e.target.value) })}
          hint={oneSeat ? t("seatsOneHint") : undefined}
        >
          {[1, 2, 3, 4].map((s) => (
            <option key={s} value={s}>
              {t("seats", { count: s })}
            </option>
          ))}
        </SelectField>
      </div>

      <div>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-gray-200 bg-surface p-4">
          <input
            type="checkbox"
            checked={form.consent}
            onChange={(e) => update({ consent: e.target.checked }, "consent")}
            aria-invalid={!!errors.consent}
            className="mt-1 h-4 w-4 shrink-0 accent-brand-red"
          />
          <span className="text-sm font-medium text-gray-800">{t("consent")}</span>
        </label>
        {errors.consent && <p className="mt-1 text-xs text-red-600">{errors.consent}</p>}
      </div>

      <div className="flex justify-end">
        <button type="submit" disabled={busy} className="btn-primary w-full sm:w-auto">
          {busy ? t("applying") : t("apply")}
        </button>
      </div>
    </form>
  );
}
