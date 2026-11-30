import { useLanguage, LANGUAGES } from "../i18n/LanguageContext";

// One small button that switches to the other language: shows "বাং" in English, "EN" in Bangla
export default function LanguageSwitcher({ className = "" }) {
  const { lang, setLang } = useLanguage();
  const next = LANGUAGES.find((l) => l.code !== lang) || LANGUAGES[0];
  return (
    <button
      type="button"
      onClick={() => setLang(next.code)}
      lang={next.code}
      aria-label={`${next.label} – Language / ভাষা`}
      title={next.label}
      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-gray-200 bg-white px-1.5 text-[11px] leading-none font-semibold text-gray-600 transition hover:border-gray-300 hover:text-gray-900 ${className}`}
    >
      {next.short}
    </button>
  );
}
