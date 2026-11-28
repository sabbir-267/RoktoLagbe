import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { Mail, ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { sendTwoFactorCode, verifyTwoFactor } from "../services/twoFactor";
import { parseError } from "../utils/errors";
import usePageTitle from "../hooks/usePageTitle";
import useT from "../i18n/useT";
import dict from "../i18n/twoStep";

const RESEND_SECONDS = 60;

// Second step of logging in for admin, doctor and bank staff accounts: a code sent by email.
// Reached from the login page with state { challenge, twoFactor: "verify" | "email", emailHint, sent, from }.
export default function TwoStep() {
  const { t } = useT(dict);
  usePageTitle(t("pageTitle"));
  const location = useLocation();
  const navigate = useNavigate();
  const { saveSession } = useAuth();
  const { challenge, twoFactor, emailHint: firstHint, sent: firstSent, from = "/dashboard" } = location.state || {};

  const [expired, setExpired] = useState(!challenge);
  const [step, setStep] = useState(twoFactor === "email" ? "email" : "code");
  const [hint, setHint] = useState(firstHint || "");
  const [sent, setSent] = useState(firstSent !== false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(() => (twoFactor === "verify" ? Date.now() : 0));
  const [now, setNow] = useState(() => Date.now());

  // Ticks once a second while the "send a new code" button is waiting
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const waitSeconds = Math.max(0, Math.ceil((sentAt + RESEND_SECONDS * 1000 - now) / 1000));

  function handleError(err) {
    if (err.response?.status === 401) setExpired(true);
    else toast.error(parseError(err).message);
  }

  async function send(e) {
    e?.preventDefault();
    if (step === "email" && !/^\S+@\S+\.\S+$/.test(email.trim())) return toast.error(t("enterEmail"));
    setBusy(true);
    try {
      const data = await sendTwoFactorCode(challenge, step === "email" ? email.trim() : undefined);
      setHint(data.emailHint);
      setSent(true);
      setSentAt(Date.now());
      setCode("");
      if (step === "code") toast.success(t("resent", { email: data.emailHint }));
      setStep("code");
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e) {
    e.preventDefault();
    const value = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(value)) return toast.error(t("enterCode"));
    setBusy(true);
    try {
      const data = await verifyTwoFactor(challenge, value);
      saveSession(data);
      toast.success(t("welcome"));
      navigate(data.user?.needsPhone ? "/add-phone" : from, { replace: true, state: { from } });
    } catch (err) {
      handleError(err);
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  const card = "w-full rounded-2xl bg-white p-8 shadow-lg";
  const input =
    "mt-1 block w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-200";

  if (expired) {
    return (
      <div className="mx-auto flex max-w-md px-4 py-12">
        <div className={`${card} text-center`}>
          <ShieldCheck className="mx-auto text-brand-blue" size={40} />
          <p className="mt-4 text-gray-700">{t("expired")}</p>
          <Link to="/login" className="btn-primary mt-6 inline-flex">
            {t("backToLogin")}
          </Link>
        </div>
      </div>
    );
  }

  if (step === "email") {
    return (
      <div className="mx-auto flex max-w-md px-4 py-12">
        <div className={card}>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-brand-blue">
            <Mail size={24} /> {t("emailTitle")}
          </h1>
          <p className="mt-2 text-sm text-gray-600">{t("emailText")}</p>
          <form onSubmit={send} className="mt-5">
            <label className="block text-sm font-medium text-gray-700" htmlFor="tf-email">
              {t("emailLabel")}
            </label>
            <input
              id="tf-email"
              type="email"
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={input}
            />
            <button type="submit" disabled={busy} className="btn-primary mt-4 w-full disabled:opacity-60">
              {busy ? t("sending") : t("sendCode")}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md px-4 py-12">
      <div className={card}>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-brand-blue">
          <ShieldCheck size={24} /> {t("verifyTitle")}
        </h1>
        <p className={`mt-2 text-sm ${sent ? "text-gray-700" : "text-red-600"}`}>
          {sent ? t("sentTo", { email: hint }) : t("notSent", { email: hint })}
        </p>
        <p className="mt-1 text-xs text-gray-500">{t("why")}</p>

        <form onSubmit={verify} className="mt-5">
          <label className="block text-sm font-medium text-gray-700" htmlFor="tf-code">
            {t("codeLabel")}
          </label>
          <input
            id="tf-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={7}
            placeholder="123456"
            className={`${input} text-center font-mono text-2xl tracking-[0.3em]`}
          />
          <button type="submit" disabled={busy} className="btn-primary mt-4 w-full disabled:opacity-60">
            {busy ? t("verifying") : t("verify")}
          </button>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy || waitSeconds > 0}
            onClick={() => send()}
            className="text-sm font-semibold text-brand-blue hover:underline disabled:cursor-not-allowed disabled:text-gray-400 disabled:no-underline"
          >
            {waitSeconds > 0 ? t("resendIn", { seconds: waitSeconds }) : t("resend")}
          </button>
          {twoFactor === "email" && (
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
              }}
              className="text-sm font-semibold text-gray-500 hover:underline"
            >
              {t("useOtherEmail")}
            </button>
          )}
        </div>
        <p className="mt-4 text-xs text-gray-500">{t("noEmail")}</p>
      </div>
    </div>
  );
}
