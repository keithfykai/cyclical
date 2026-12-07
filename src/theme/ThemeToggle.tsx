// The sun/moon button (theme.js [data-theme-toggle]). The icon shows the mode you'd switch to.
import { toggleTheme, useTheme } from "./theme.ts";

const SUN = (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></svg>
);
const MOON = (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></svg>
);

export function ThemeToggle({ className = "theme-btn" }: { className?: string }) {
  const dark = useTheme() === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button type="button" className={className} data-theme-toggle aria-label={label} title={label} onClick={toggleTheme}>
      {dark ? SUN : MOON}
    </button>
  );
}
