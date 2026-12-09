import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  HeartHandshake, Baby, Tent, Ambulance, Megaphone, Sparkles, Copy, ShieldCheck, CheckCircle2, Quote, Wallet, Crown, ServerCog, Cloud,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { getFundSummary, reportFundDonation, getMyFundDonations, FUND_PURPOSES } from "../services/fund";
import { FUND_ACCOUNTS, QUICK_AMOUNTS } from "../data/fund";
import { parseError } from "../utils/errors";
import useT from "../i18n/useT";
import dict from "../i18n/fund";
import FormField from "../components/FormField";
import SelectField from "../components/SelectField";
import TopSupporterSlider from "../components/TopSupporterSlider";

const PURPOSE_ICON = {
  where_needed: Sparkles,
  thalassemia: Baby,
  blood_camps: Tent,
  emergency: Ambulance,
  awareness: Megaphone,
  platform: ServerCog,
  hosting: Cloud,
};
const STATUS_CHIP = {
  pending: "bg-amber-50 text-amber-800",
  confirmed: "bg-green-50 text-green-700",
  rejected: "bg-gray-100 text-gray-600",
};
const ACCOUNTS = FUND_ACCOUNTS.filter((a) => a.number);
const emptyForm = (user) => ({
  amount: "", method: ACCOUNTS[0]?.method || "", senderAccount: "", transactionId: "", purpose: "where_needed",
  name: user?.name || "", phone: user?.phone || "", email: "", message: "", anonymous: false,
});

// Lifeline Fund: money for RoktoLagbe's public welfare work. Donors send with their own payment
// app and report it here; admins confirm each gift before it is counted.
export default function LifelineFund() {
  const { t, n, date } = useT(dict);
  const { user } = useAuth();
  const [summary, setSummary] = useState(null);
  const [mine, setMine] = useState(null);
  const [reload, setReload] = useState(0);
  const taka = (v) => `৳${n(v)}`;

  useEffect(() => {
    getFundSummary().then(setSummary).catch(() => setSummary({ supporters: 0, gifts: 0, top: [] }));
  }, [reload]);
  useEffect(() => {
    if (!user) return;
    getMyFundDonations().then(setMine).catch(() => {});
  }, [user, reload]);

  const scrollToGive = () => document.getElementById("give")?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div>
      {/* Hero: the inspiring line first */}
      <section className="relative overflow-hidden bg-gradient-to-br from-brand-red-dark via-brand-red to-[#7a1730] text-white">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
        <div className="relative mx-auto max-w-4xl px-4 py-14 text-center md:py-20">
          <p className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-sm font-semibold ring-1 ring-white/20">
            <HeartHandshake size={16} /> {t("name")}
          </p>
          <h1 className="mx-auto mt-6 max-w-3xl text-3xl font-extrabold leading-tight md:text-5xl">
            <Quote size={28} className="mr-2 inline -translate-y-3 rotate-180 text-red-200" aria-hidden="true" />
            {t("quote")}
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-red-50/90">{t("intro")}</p>
          <button
            type="button"
            onClick={scrollToGive}
            className="mt-8 inline-flex items-center gap-2 rounded-lg bg-white px-7 py-3 font-semibold text-brand-red shadow-lg shadow-black/10 transition hover:bg-red-50"
          >
            <HeartHandshake size={18} /> {t("giveNow")}
          </button>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 pb-16">
        {/* Top supporters: names and pictures only. Amounts are never shown publicly. */}
        <section className="card relative z-10 -mt-8 p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900">
              <Crown size={20} className="text-amber-500" /> {t("topTitle")}
            </h2>
            {summary?.supporters > 0 && (
              <p className="text-sm text-gray-500">{t("supportersCount", { count: n(summary.supporters) })}</p>
            )}
          </div>
          {!summary ? (
            <p className="mt-4 text-sm text-gray-400">…</p>
          ) : summary.top.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">{t("topEmpty")}</p>
          ) : (
            <TopSupporterSlider people={summary.top} n={n} t={t} />
          )}
        </section>

        {/* Where it goes */}
        <section className="mt-14">
          <h2 className="text-center text-2xl font-bold text-gray-900">{t("whereTitle")}</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FUND_PURPOSES.filter((p) => p !== "where_needed").map((p) => {
              const Icon = PURPOSE_ICON[p];
              return (
                <div key={p} className="card p-5">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-brand-red">
                    <Icon size={22} />
                  </span>
                  <h3 className="mt-3 font-semibold text-gray-900">{t(`purpose_${p}`)}</h3>
                  <p className="mt-1 text-sm text-gray-500">{t(`purpose_${p}_text`)}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* How to give + accounts + form */}
        <section id="give" className="mt-14 grid scroll-mt-24 gap-6 lg:grid-cols-[1fr_1.15fr]">
          <div className="space-y-6">
            <div className="card p-6">
              <h2 className="text-xl font-bold text-gray-900">{t("howTitle")}</h2>
              <ol className="mt-4 space-y-4">
                {["step1", "step2", "step3"].map((k, i) => (
                  <li key={k} className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-blue text-sm font-bold text-white">
                      {n(i + 1)}
                    </span>
                    <p className="text-sm text-gray-600">{t(k)}</p>
                  </li>
                ))}
              </ol>
            </div>
            <Accounts t={t} />
            <p className="flex items-start gap-2 px-1 text-sm text-gray-500">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-green-600" /> {t("trust")}
            </p>
          </div>

          {ACCOUNTS.length > 0 ? (
            <GiveForm t={t} taka={taka} user={user} onDone={() => setReload((k) => k + 1)} />
          ) : (
            <div className="card flex flex-col items-center justify-center p-8 text-center">
              <Wallet size={36} className="text-gray-300" />
              <p className="mt-3 max-w-sm text-sm text-gray-500">{t("accountsSoon")}</p>
            </div>
          )}
        </section>

        {/* The signed-in donor's own gifts */}
        {user && mine?.donations?.length > 0 && (
          <section className="card mt-10 p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-bold text-gray-900">{t("myTitle")}</h2>
              <p className="text-sm font-semibold text-green-700">{t("myTotal", { amount: taka(mine.confirmedTotal) })}</p>
            </div>
            <ul className="mt-4 divide-y divide-gray-100">
              {mine.donations.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <div>
                    <span className="font-semibold text-gray-900">{taka(d.amount)}</span>
                    <span className="text-gray-500"> · {t(`method_${d.method}`)} · {date(d.createdAt, { day: "numeric", month: "short", year: "numeric" })}</span>
                    <div className="text-xs text-gray-400">{d.reference} · {d.transactionId}</div>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CHIP[d.status]}`}>
                    {t(`status_${d.status}`)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

      </div>
    </div>
  );
}

function Accounts({ t }) {
  const copy = (num) => {
    navigator.clipboard?.writeText(num).then(() => toast.success(t("copied")), () => {});
  };
  return (
    <div className="card p-6">
      <h2 className="text-xl font-bold text-gray-900">{t("accountsTitle")}</h2>
      {ACCOUNTS.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">{t("accountsSoon")}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {ACCOUNTS.map((a) => (
            <li key={a.method} className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {t(`method_${a.method}`)} {a.type && <span className="font-normal text-gray-400">· {a.type}</span>}
                </p>
                <p className="font-mono text-lg tracking-wide text-brand-blue">{a.number}</p>
                {a.note && <p className="text-xs text-gray-500">{a.note}</p>}
              </div>
              <button
                type="button"
                onClick={() => copy(a.number)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
              >
                <Copy size={15} /> {t("copy")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-gray-400">{t("onlineSoon")}</p>
    </div>
  );
}

function GiveForm({ t, taka, user, onDone }) {
  const [form, setForm] = useState(() => emptyForm(user));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const validate = () => {
    const e = {};
    if (!/^\d+$/.test(String(form.amount)) || +form.amount < 10 || +form.amount > 1000000) e.amount = t("errAmount");
    if (!form.method) e.method = t("errMethod");
    if (!/^[A-Za-z0-9-]{6,40}$/.test(form.transactionId.trim())) e.transactionId = t("errTx");
    if (!user) {
      if (!form.name.trim()) e.name = t("errName");
      if (!/^(\+?880|0)1[3-9]\d{8}$/.test(form.phone.replace(/[\s-]/g, ""))) e.phone = t("errPhone");
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      const body = {
        amount: Number(form.amount),
        method: form.method,
        transactionId: form.transactionId.trim(),
        purpose: form.purpose,
        anonymous: form.anonymous,
        ...(form.senderAccount.trim() && { senderAccount: form.senderAccount.trim() }),
        ...(form.message.trim() && { message: form.message.trim() }),
        ...(!user && { name: form.name.trim(), phone: form.phone.trim() }),
        ...(!user && form.email.trim() && { email: form.email.trim() }),
      };
      const d = await reportFundDonation(body);
      setDone(d.donation);
      onDone();
    } catch (err) {
      toast.error(parseError(err).message);
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <div className="card flex flex-col items-center justify-center p-8 text-center">
        <CheckCircle2 size={48} className="text-green-600" />
        <h2 className="mt-4 text-2xl font-bold text-gray-900">{t("thanksTitle")}</h2>
        <p className="mt-2 max-w-sm text-gray-600">{t("thanksText", { ref: done.reference, amount: taka(done.amount) })}</p>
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
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="card space-y-4 p-6">
      <h2 className="text-xl font-bold text-gray-900">{t("formTitle")}</h2>

      <div>
        <span className="text-sm font-medium text-gray-700">{t("amount")}</span>
        <div className="mt-1 grid grid-cols-4 gap-2">
          {QUICK_AMOUNTS.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={+form.amount === a}
              onClick={() => set({ amount: String(a) })}
              className={`rounded-lg border py-2 text-sm font-semibold transition ${
                +form.amount === a ? "border-brand-red bg-red-50 text-brand-red" : "border-gray-300 text-gray-700 hover:border-brand-red"
              }`}
            >
              ৳{a.toLocaleString("en-IN")}
            </button>
          ))}
        </div>
        <div className="mt-2">
          <FormField
            label={t("otherAmount")}
            type="number"
            inputMode="numeric"
            min={10}
            value={form.amount}
            error={errors.amount}
            onChange={(e) => set({ amount: e.target.value })}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label={t("method")} value={form.method} error={errors.method} onChange={(e) => set({ method: e.target.value })}>
          <option value="">{t("choose")}</option>
          {ACCOUNTS.map((a) => (
            <option key={a.method} value={a.method}>
              {t(`method_${a.method}`)}
            </option>
          ))}
        </SelectField>
        <SelectField label={t("purpose")} value={form.purpose} onChange={(e) => set({ purpose: e.target.value })}>
          {FUND_PURPOSES.map((p) => (
            <option key={p} value={p}>
              {t(`purpose_${p}`)}
            </option>
          ))}
        </SelectField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={t("transactionId")}
          value={form.transactionId}
          error={errors.transactionId}
          hint={t("transactionHint")}
          maxLength={40}
          autoCapitalize="characters"
          onChange={(e) => set({ transactionId: e.target.value })}
        />
        <FormField
          label={t("senderAccount")}
          value={form.senderAccount}
          maxLength={40}
          onChange={(e) => set({ senderAccount: e.target.value })}
        />
      </div>

      {!user && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t("yourName")} value={form.name} error={errors.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
          <FormField label={t("phone")} type="tel" inputMode="tel" value={form.phone} error={errors.phone} onChange={(e) => set({ phone: e.target.value })} />
          <FormField label={t("email")} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
        </div>
      )}

      <label className="block">
        <span className="text-sm font-medium text-gray-700">{t("message")}</span>
        <textarea
          value={form.message}
          maxLength={300}
          rows={2}
          placeholder={t("messagePh")}
          onChange={(e) => set({ message: e.target.value })}
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none transition focus:border-brand-blue focus:ring-2 focus:ring-blue-200"
        />
      </label>

      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={form.anonymous} onChange={(e) => set({ anonymous: e.target.checked })} className="h-4 w-4 accent-brand-red" />
        {t("anonymous")}
      </label>

      <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-base">
        <HeartHandshake size={18} /> {saving ? t("sending") : t("submit")}
      </button>
    </form>
  );
}
