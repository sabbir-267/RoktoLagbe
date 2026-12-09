import { useState } from "react";
import toast from "react-hot-toast";
import {
  HeartPulse,
  Award,
  Users,
  CheckCircle2,
  HandHelping,
  Target,
  Quote,
  BookOpen,
  Shirt,
  Gift,
  LifeBuoy,
  Droplet,
  Megaphone,
  Stethoscope,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import {
  applyToVolunteer,
  VOLUNTEER_INTERESTS,
  VOLUNTEER_AVAILABILITY,
  VOLUNTEER_OCCUPATIONS,
} from "../services/volunteers";
import { BLOOD_GROUPS, DIVISIONS, DIVISION_NAMES } from "../data/bangladesh";
import { BBF } from "../data/contact";
import { parseError } from "../utils/errors";
import useT from "../i18n/useT";
import dict from "../i18n/volunteer";
import FormField from "../components/FormField";
import SelectField from "../components/SelectField";

// Icons for the seven programmes on BBF's letterhead (texts work1..work7)
const WORK = [BookOpen, Shirt, Gift, LifeBuoy, Droplet, Megaphone, Stethoscope];

const emptyForm = (user) => ({
  name: user?.name || "",
  phone: user?.phone || "",
  email: user?.email || "",
  gender: "",
  age: "",
  bloodGroup: "",
  district: "",
  area: "",
  occupation: "",
  institution: "",
  interests: [],
  availability: "",
  motivation: "",
  experience: "",
});

// Apply to volunteer with Bondhu Britto Foundation (BBF). The application is emailed to BBF.
export default function Volunteer() {
  const { t, n, dist, lang } = useT(dict);
  const { user } = useAuth();
  const [form, setForm] = useState(() => emptyForm(user));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);
  // Editing a field clears its error message
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => {
      const keys = Object.keys(patch).filter((k) => e[k]);
      if (!keys.length) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  };
  const toggleInterest = (k) =>
    set({
      interests: form.interests.includes(k)
        ? form.interests.filter((x) => x !== k)
        : [...form.interests, k],
    });

  const validate = () => {
    const e = {};
    if (form.name.trim().length < 2) e.name = t("errName");
    if (!/^(\+?880|0)1[3-9]\d{8}$/.test(form.phone.replace(/[\s-]/g, "")))
      e.phone = t("errPhone");
    if (form.age && !(+form.age >= 14 && +form.age <= 90)) e.age = t("errAge");
    if (!form.district) e.district = t("errDistrict");
    if (!form.occupation) e.occupation = t("errOccupation");
    if (form.interests.length === 0) e.interests = t("errInterests");
    if (!form.availability) e.availability = t("errAvailability");
    if (form.motivation.trim().length < 20) e.motivation = t("errMotivation");
    setErrors(e);
    if (Object.keys(e).length) {
      document
        .querySelector(`[data-field="${Object.keys(e)[0]}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    return Object.keys(e).length === 0;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      const body = { ...form, age: form.age ? Number(form.age) : undefined };
      for (const k of Object.keys(body))
        if (body[k] === "" || body[k] === undefined) delete body[k];
      await applyToVolunteer(body);
      setDone({
        name: form.name.trim().split(" ")[0],
        phone: form.phone.trim(),
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const perks = [
    [HeartPulse, t("perk1")],
    [Award, t("perk2")],
    [Users, t("perk3")],
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      {/* Letterhead: motto, name, founding date */}
      <section className="card overflow-hidden">
        <div className="px-6 pb-8 pt-6 text-center sm:px-10">
          <div
            className={`flex justify-between text-xs font-semibold text-gray-500 sm:text-sm ${lang === "bn" ? "" : "uppercase tracking-[0.3em]"}`}
          >
            <span>{t("motto1")}</span>
            <span>{t("motto2")}</span>
            <span>{t("motto3")}</span>
          </div>
          {BBF.logo && (
            <img
              src={BBF.logo}
              alt=""
              className="mx-auto mt-4 h-20 w-20 rounded-full object-contain ring-2 ring-red-200"
            />
          )}
          <h1 className="mt-3 font-serif text-3xl font-bold tracking-wide text-brand-blue sm:text-5xl">
            {t("orgName")}
          </h1>
          <p className="mt-2 font-semibold text-brand-red">{t("founded")}</p>
          <p className="mt-3 inline-block rounded-full bg-red-50 px-4 py-1 text-sm font-semibold text-brand-red">
            {t("tagline")}
          </p>
        </div>
        <div className="h-1 bg-brand-red" />
        <div className="mt-0.5 h-0.5 bg-brand-blue" />

        <div className="space-y-6 px-6 py-8 sm:px-10">
          <div className="rounded-xl border-l-4 border-brand-red bg-red-50 p-4 sm:p-5">
            <h2 className="flex items-center gap-2 font-bold text-brand-red">
              <Target size={18} /> {t("aimTitle")}
            </h2>
            <p className="mt-1 leading-relaxed text-gray-800">{t("aimText")}</p>
          </div>

          <div>
            <h2 className="text-lg font-bold text-gray-900">
              {t("beliefTitle")}
            </h2>
            <p className="mt-2 leading-relaxed text-gray-700">{t("belief1")}</p>
            <p className="mt-2 leading-relaxed text-gray-700">{t("belief2")}</p>
          </div>

          <blockquote className="relative rounded-xl bg-blue-50 px-10 py-5 text-center sm:px-12">
            <Quote size={28} className="absolute left-3 top-3 text-blue-200" />
            <p className="font-serif text-lg font-semibold italic leading-relaxed text-brand-blue">
              {t("pledge")}
            </p>
          </blockquote>
        </div>
      </section>

      {/* What we do */}
      <section className="mt-10">
        <h2 className="text-center text-2xl font-bold text-brand-blue">
          {t("workTitle")}
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-center text-gray-600">
          {t("workLead")}
        </p>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {WORK.map((Icon, i) => (
            <li key={i} className="card flex items-start gap-3 p-4">
              <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-brand-red">
                <Icon size={22} />
                <span className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand-blue text-[11px] font-bold text-white">
                  {n(i + 1)}
                </span>
              </span>
              <p className="text-sm leading-relaxed text-gray-700">
                {t(`work${i + 1}`)}
              </p>
            </li>
          ))}
        </ol>
      </section>

      {/* Join */}
      <section className="mx-auto mt-12 max-w-3xl text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-red">
          {t("eyebrow")}
        </p>
        <h2 className="mt-1 text-3xl font-bold text-brand-blue">
          {t("joinTitle")}
        </h2>
        <p className="mx-auto mt-3 max-w-2xl text-gray-600">{t("lead")}</p>
        <ul className="mt-6 grid gap-3 text-left sm:grid-cols-3">
          {perks.map(([Icon, text]) => (
            <li
              key={text}
              className="flex items-start gap-2 rounded-xl bg-white p-3 text-sm text-gray-700 shadow-sm"
            >
              <Icon size={18} className="mt-0.5 shrink-0 text-brand-red" />{" "}
              {text}
            </li>
          ))}
        </ul>
      </section>

      <div className="mx-auto max-w-3xl">
        {done ? (
          <section className="card mt-8 flex flex-col items-center p-8 text-center">
            <CheckCircle2 size={52} className="text-green-600" />
            <h2 className="mt-4 text-2xl font-bold text-gray-900">
              {t("doneTitle", { name: done.name })}
            </h2>
            <p className="mt-2 max-w-md text-gray-600">
              {t("doneText", { phone: done.phone })}
            </p>
            <button
              type="button"
              onClick={() => {
                setDone(null);
                setForm(emptyForm(user));
              }}
              className="btn-secondary mt-6"
            >
              {t("another")}
            </button>
          </section>
        ) : (
          <form
            onSubmit={submit}
            noValidate
            className="card mt-8 space-y-6 p-6 sm:p-8"
          >
            <div>
              <h2 className="text-xl font-bold text-gray-900">
                {t("formTitle")}
              </h2>
              <p className="mt-1 text-sm text-gray-500">{t("formNote")}</p>
            </div>

            <fieldset className="space-y-4">
              <legend className="mb-3 text-sm font-semibold uppercase tracking-wide text-brand-blue">
                {t("sectionYou")}
              </legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <div data-field="name">
                  <FormField
                    label={t("name")}
                    value={form.name}
                    error={errors.name}
                    maxLength={80}
                    onChange={(e) => set({ name: e.target.value })}
                  />
                </div>
                <div data-field="phone">
                  <FormField
                    label={t("phone")}
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    error={errors.phone}
                    onChange={(e) => set({ phone: e.target.value })}
                  />
                </div>
                <FormField
                  label={t("email")}
                  type="email"
                  value={form.email}
                  onChange={(e) => set({ email: e.target.value })}
                />
                <div className="grid grid-cols-3 gap-3">
                  <SelectField
                    label={t("gender")}
                    value={form.gender}
                    onChange={(e) => set({ gender: e.target.value })}
                  >
                    <option value="">-</option>
                    <option value="male">{t("male")}</option>
                    <option value="female">{t("female")}</option>
                    <option value="other">{t("other")}</option>
                  </SelectField>
                  <div data-field="age">
                    <FormField
                      label={t("age")}
                      type="number"
                      inputMode="numeric"
                      min={14}
                      max={90}
                      value={form.age}
                      error={errors.age}
                      onChange={(e) => set({ age: e.target.value })}
                    />
                  </div>
                  <SelectField
                    label={t("bloodGroup")}
                    value={form.bloodGroup}
                    onChange={(e) => set({ bloodGroup: e.target.value })}
                  >
                    <option value="">-</option>
                    {BLOOD_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </SelectField>
                </div>
                <div data-field="district">
                  <SelectField
                    label={t("district")}
                    value={form.district}
                    error={errors.district}
                    onChange={(e) => set({ district: e.target.value })}
                  >
                    <option value="">{t("selectDistrict")}</option>
                    {DIVISION_NAMES.map((div) => (
                      <optgroup key={div} label={dist(div)}>
                        {DIVISIONS[div].map((d) => (
                          <option key={d} value={d}>
                            {dist(d)}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </SelectField>
                </div>
                <FormField
                  label={t("area")}
                  value={form.area}
                  maxLength={120}
                  onChange={(e) => set({ area: e.target.value })}
                />
                <div data-field="occupation">
                  <SelectField
                    label={t("occupation")}
                    value={form.occupation}
                    error={errors.occupation}
                    onChange={(e) => set({ occupation: e.target.value })}
                  >
                    <option value="">{t("choose")}</option>
                    {VOLUNTEER_OCCUPATIONS.map((o) => (
                      <option key={o} value={o}>
                        {t(`occ_${o}`)}
                      </option>
                    ))}
                  </SelectField>
                </div>
                <FormField
                  label={t("institution")}
                  value={form.institution}
                  maxLength={120}
                  onChange={(e) => set({ institution: e.target.value })}
                />
              </div>
            </fieldset>

            <fieldset className="space-y-4">
              <legend className="mb-3 text-sm font-semibold uppercase tracking-wide text-brand-blue">
                {t("sectionHelp")}
              </legend>
              <div data-field="interests">
                <span className="text-sm font-medium text-gray-700">
                  {t("interests")}
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {VOLUNTEER_INTERESTS.map((k) => {
                    const on = form.interests.includes(k);
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleInterest(k)}
                        className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                          on
                            ? "border-brand-red bg-red-50 text-brand-red"
                            : "border-gray-300 text-gray-700 hover:border-brand-red"
                        }`}
                      >
                        {on && "✓ "}
                        {t(`int_${k}`)}
                      </button>
                    );
                  })}
                </div>
                {errors.interests && (
                  <span className="mt-1 block text-xs text-red-600">
                    {errors.interests}
                  </span>
                )}
              </div>
              <div data-field="availability" className="sm:w-1/2">
                <SelectField
                  label={t("availability")}
                  value={form.availability}
                  error={errors.availability}
                  onChange={(e) => set({ availability: e.target.value })}
                >
                  <option value="">{t("choose")}</option>
                  {VOLUNTEER_AVAILABILITY.map((a) => (
                    <option key={a} value={a}>
                      {t(`av_${a}`)}
                    </option>
                  ))}
                </SelectField>
              </div>
              <label className="block" data-field="motivation">
                <span className="text-sm font-medium text-gray-700">
                  {t("motivation")}
                </span>
                <textarea
                  value={form.motivation}
                  maxLength={1000}
                  rows={4}
                  placeholder={t("motivationPh")}
                  onChange={(e) => set({ motivation: e.target.value })}
                  className={`mt-1 w-full rounded-lg border bg-white px-3 py-2.5 outline-none transition focus:ring-2 ${
                    errors.motivation
                      ? "border-red-400 focus:ring-red-200"
                      : "border-gray-300 focus:border-brand-blue focus:ring-blue-200"
                  }`}
                />
                {errors.motivation && (
                  <span className="mt-1 block text-xs text-red-600">
                    {errors.motivation}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-sm font-medium text-gray-700">
                  {t("experience")}
                </span>
                <textarea
                  value={form.experience}
                  maxLength={600}
                  rows={2}
                  onChange={(e) => set({ experience: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
                />
              </label>
            </fieldset>

            <button
              type="submit"
              disabled={saving}
              className="btn-primary w-full py-3 text-base"
            >
              <HandHelping size={18} /> {saving ? t("sending") : t("submit")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
