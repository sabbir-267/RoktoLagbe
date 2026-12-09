// Light / dark theme. The choice is kept in localStorage; index.html applies it before the
// page paints, so there's no white flash when a dark-mode user opens the site.
const STORAGE_KEY = "rokto_theme";
const BAR_COLOR = { light: "#b3202f", dark: "#0b111d" };

export const getTheme = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");

export const setTheme = (theme) => {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR_COLOR[theme]);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode: the choice just isn't remembered
  }
  window.dispatchEvent(new CustomEvent("rokto-theme", { detail: theme }));
};
