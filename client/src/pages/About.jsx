import { Link } from "react-router-dom";
import { Target, Eye, Megaphone, Search, Building2, Car, Stethoscope, ShieldCheck, HeartHandshake } from "lucide-react";
import logo from "../assets/logo.jpeg";
import useT from "../i18n/useT";
import dict from "../i18n/about";
import { useAuth } from "../context/AuthContext";
import { becomeDonorLink } from "../utils/donorCta";
import BbfName from "../components/BbfName";

const FEATURES = [
  ["fRequests", Megaphone, "/requests"],
  ["fDonors", Search, "/donors"],
  ["fBanks", Building2, "/blood-banks"],
  ["fRide", Car, null],
  ["fDoctors", Stethoscope, "/doctors"],
  ["fSafe", ShieldCheck, null],
];

export default function About() {
  const { t } = useT(dict);
  const { user } = useAuth();
  const donorLink = becomeDonorLink(user);

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <section className="flex flex-col items-center text-center">
        <img src={logo} alt="RoktoLagbe" className="h-20 w-20 rounded-full object-cover ring-1 ring-gray-200" />
        <p className="mt-5 text-sm font-semibold uppercase tracking-wide text-brand-red">{t("aboutEyebrow")}</p>
        <h1 className="mt-2 text-3xl font-bold text-brand-blue sm:text-4xl">{t("aboutTitle")}</h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-gray-600">{t("aboutLead")}</p>
        <p className="mt-3 text-sm font-medium text-gray-500">
          {t("aboutBbfBefore")} <BbfName name={t("aboutBbfName")} size="h-6 w-6" />
          {t("aboutBbfAfter") && ` ${t("aboutBbfAfter")}`}
        </p>
      </section>

      <section className="mt-12 grid gap-4 md:grid-cols-2">
        {[
          ["mission", Target],
          ["vision", Eye],
        ].map(([key, Icon]) => (
          <div key={key} className="rounded-2xl bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2 text-brand-red">
              <Icon size={20} />
              <h2 className="font-semibold text-brand-blue">{t(`${key}Title`)}</h2>
            </div>
            <p className="mt-2 leading-relaxed text-gray-600">{t(`${key}Text`)}</p>
          </div>
        ))}
      </section>

      <section className="mt-12">
        <h2 className="text-center text-2xl font-bold text-brand-blue">{t("whatTitle")}</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([key, Icon, to]) => {
            const body = (
              <>
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-50 text-brand-red">
                  <Icon size={20} />
                </span>
                <h3 className="mt-3 font-semibold text-gray-800">{t(`${key}Title`)}</h3>
                <p className="mt-1 text-sm leading-relaxed text-gray-500">{t(`${key}Text`)}</p>
              </>
            );
            return to ? (
              <Link key={key} to={to} className="rounded-2xl bg-white p-5 shadow-sm transition hover:shadow-md">
                {body}
              </Link>
            ) : (
              <div key={key} className="rounded-2xl bg-white p-5 shadow-sm">
                {body}
              </div>
            );
          })}
        </div>
      </section>

      <section className="mt-12 rounded-2xl bg-brand-blue px-6 py-10 text-center text-white">
        <HeartHandshake className="mx-auto" size={36} />
        <h2 className="mt-3 text-2xl font-bold">{t("ctaTitle")}</h2>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {donorLink && (
            <Link
              to={donorLink}
              className="rounded-lg bg-brand-red px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-red-dark"
            >
              {t("ctaDonor")}
            </Link>
          )}
          <Link
            to="/contact"
            className="rounded-lg border border-white/60 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10"
          >
            {t("ctaContact")}
          </Link>
        </div>
      </section>
    </div>
  );
}
