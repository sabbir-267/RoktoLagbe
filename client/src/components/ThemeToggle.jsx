import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import useT from "../i18n/useT";
import layout from "../i18n/layout";
import { getTheme, setTheme } from "../theme/theme";

// Moon in light mode, sun in dark mode. Every toggle on the page stays in step.
export default function ThemeToggle({ className = "", withLabel = false }) {
  const { t } = useT(layout);
  const [theme, setLocal] = useState(getTheme);

  useEffect(() => {
    const sync = (e) => setLocal(e.detail);
    window.addEventListener("rokto-theme", sync);
    return () => window.removeEventListener("rokto-theme", sync);
  }, []);

  const dark = theme === "dark";
  const label = dark ? t("lightMode") : t("darkMode");
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={label}
      aria-pressed={dark}
      title={label}
      className={`items-center gap-2 rounded-lg p-2 text-gray-600 transition hover:bg-gray-100 hover:text-gray-900 ${className}`}
    >
      {dark ? <Sun size={20} /> : <Moon size={20} />}
      {withLabel && <span className="text-sm font-medium">{label}</span>}
    </button>
  );
}
