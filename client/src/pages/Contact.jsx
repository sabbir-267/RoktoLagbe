import { Link } from "react-router-dom";
import { Mail, Phone, MessageSquareWarning, ExternalLink, Lightbulb, Headset, HandHelping } from "lucide-react";
import SupportLogo from "../components/support/SupportLogo";
import useT from "../i18n/useT";
import dict from "../i18n/about";
import { CONTACT, BBF } from "../data/contact";
import { FacebookIcon, XIcon } from "../components/SocialIcons";

// The channels shown here; each link comes from src/data/contact.js
const CHANNELS = [
  { key: "email", Icon: Mail, tone: "bg-red-50 text-brand-red", href: (v) => `mailto:${v}`, show: (v) => v },
  { key: "facebook", Icon: FacebookIcon, tone: "bg-blue-50 text-[#1877F2]", href: (v) => v, show: () => null, label: "visitFacebook" },
  { key: "x", Icon: XIcon, tone: "bg-gray-100 text-black", href: (v) => v, show: () => null, label: "visitX" },
];

// Bondhu Britto Foundation, RoktoLagbe's parent organisation (links from src/data/contact.js)
function ParentOrg({ t }) {
  const links = [
    BBF.email && { href: `mailto:${BBF.email}`, Icon: Mail, text: BBF.email, label: t("email") },
    BBF.facebook && { href: BBF.facebook, Icon: FacebookIcon, text: t("facebook"), label: t("facebook"), external: true },
    BBF.x && { href: BBF.x, Icon: XIcon, text: "X", label: "X", external: true },
  ].filter(Boolean);

  return (
    <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm sm:p-8">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-red">{t("parentEyebrow")}</p>
      <div className="mt-3 flex flex-col gap-5 sm:flex-row sm:items-center">
        {BBF.logo ? (
          <img src={BBF.logo} alt={t("bbfName")} className="h-20 w-20 shrink-0 rounded-full object-contain ring-1 ring-gray-200" />
        ) : (
          <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-brand-blue text-xl font-extrabold text-white">
            BBF
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-brand-blue">{t("bbfName")}</h2>
          <p className="mt-1 text-sm text-gray-600">{t("bbfText")}</p>
          {links.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {links.map(({ href, Icon, text, label, external }) => (
                <a
                  key={href}
                  href={href}
                  aria-label={`${t("bbfName")}: ${label}`}
                  {...(external && { target: "_blank", rel: "noopener noreferrer" })}
                  className="inline-flex items-center gap-2 rounded-full border border-gray-200 px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:border-brand-blue hover:text-brand-blue"
                >
                  <Icon size={15} /> <span className="break-all">{text}</span>
                </a>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-sm text-gray-400">{t("comingSoon")}</p>
          )}
        </div>
      </div>

      {/* Volunteer with BBF */}
      <div className="mt-6 flex flex-col items-start gap-4 rounded-xl border border-red-100 bg-red-50 p-5 sm:flex-row sm:items-center">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white text-brand-red">
          <HandHelping size={24} />
        </span>
        <div className="flex-1">
          <p className="font-semibold text-gray-900">{t("volunteerTitle")}</p>
          <p className="mt-0.5 text-sm text-gray-600">{t("volunteerText")}</p>
        </div>
        {BBF.volunteerForm ? (
          <a href={BBF.volunteerForm} target="_blank" rel="noopener noreferrer" className="btn-primary shrink-0">
            {t("volunteerButton")} <ExternalLink size={15} />
          </a>
        ) : (
          <Link to="/volunteer" className="btn-primary shrink-0">
            {t("volunteerButton")}
          </Link>
        )}
      </div>
    </section>
  );
}

export default function Contact() {
  const { t, n } = useT(dict);

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <section className="text-center">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-red">{t("contactEyebrow")}</p>
        <h1 className="mt-2 text-3xl font-bold text-brand-blue sm:text-4xl">{t("contactTitle")}</h1>
        <p className="mx-auto mt-3 max-w-xl text-gray-600">{t("contactLead")}</p>
      </section>

      <section className="mt-10 grid gap-4 md:grid-cols-3">
        {CHANNELS.map(({ key, Icon, tone, href, show, label }) => {
          const value = CONTACT[key];
          const inner = (
            <>
              <span className={`flex h-12 w-12 items-center justify-center rounded-xl ${tone}`}>
                <Icon size={24} />
              </span>
              <h2 className="mt-4 flex items-center gap-1.5 font-semibold text-gray-800">
                {t(key)} {value && key !== "email" && <ExternalLink size={14} className="text-gray-400" />}
              </h2>
              <p className="mt-1 text-sm text-gray-500">{t(`${key}Text`)}</p>
              <p className={`mt-3 break-all text-sm font-semibold ${value ? "text-brand-blue" : "text-gray-400"}`}>
                {value ? show(value) || t(label) : t("comingSoon")}
              </p>
            </>
          );
          return value ? (
            <a
              key={key}
              href={href(value)}
              {...(key !== "email" && { target: "_blank", rel: "noopener noreferrer" })}
              className="rounded-2xl bg-white p-6 shadow-sm transition hover:shadow-md"
            >
              {inner}
            </a>
          ) : (
            <div key={key} className="rounded-2xl bg-white p-6 shadow-sm">
              {inner}
            </div>
          );
        })}
      </section>

      <section className="mt-8 flex flex-col items-start gap-4 rounded-2xl border border-blue-100 bg-blue-50 p-6 sm:flex-row sm:items-center">
        <SupportLogo size="h-14 w-14" />
        <div className="flex-1">
          <h2 className="flex items-center gap-2 font-semibold text-gray-900">
            <Headset size={18} className="text-brand-blue" /> {t("chatTitle")}
          </h2>
          <p className="mt-1 text-sm text-gray-600">{t("chatText")}</p>
        </div>
        <Link to="/support" className="btn-primary shrink-0">
          {t("chatButton")}
        </Link>
      </section>

      <ParentOrg t={t} />

      <section className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-red-100 bg-red-50 p-6">
          <div className="flex items-center gap-2 font-semibold text-brand-red-dark">
            <Phone size={18} /> {t("emergencyTitle")}
          </div>
          <p className="mt-2 text-sm text-brand-red-dark">
            {t("emergencyBefore")} <strong>{n(999)}</strong> {t("emergencyAfter")}
          </p>
          <Link to="/requests/new" className="mt-3 inline-block text-sm font-semibold text-brand-red hover:underline">
            {t("postRequest")} →
          </Link>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 font-semibold text-gray-800">
            <MessageSquareWarning size={18} className="text-brand-blue" /> {t("problemTitle")}
          </div>
          <p className="mt-2 text-sm text-gray-500">{t("problemText")}</p>
          <Link to="/complaints" className="mt-3 inline-block text-sm font-semibold text-brand-blue hover:underline">
            {t("openComplaints")} →
          </Link>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 font-semibold text-gray-800">
            <Lightbulb size={18} className="text-violet-600" /> {t("feedbackTitle")}
          </div>
          <p className="mt-2 text-sm text-gray-500">{t("feedbackText")}</p>
          <Link to="/complaints?type=feedback" className="mt-3 inline-block text-sm font-semibold text-brand-blue hover:underline">
            {t("openFeedback")} →
          </Link>
        </div>
      </section>
    </div>
  );
}
