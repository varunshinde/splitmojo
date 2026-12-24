"use client";

import { useEffect, useState } from "react";
import { parseThemePreference, resolveTheme, THEME_STORAGE_KEY, type ThemePreference } from "@/lib/theme";

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

/* Icon-only presentation (#216): sun = Light, moon = Dark,
   half-circle = System. Words survive as aria-label/title; Settings
   keeps the worded control that teaches the icons. Ink/neutral only:
   teal/orange mean money direction everywhere else. */
function ThemeIcon({ value }: { value: ThemePreference }) {
  const cls = "h-5 w-5";
  if (value === "light")
    return (
      <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className={cls}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    );
  if (value === "dark")
    return (
      <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true" className={cls}>
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
    );
  return (
    <svg fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true" className={cls}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Light / Dark / System segmented control (#155). One shared control,
 * two entry points (Settings card + account menu) so they can never
 * drift. Applies immediately, persists to localStorage, and follows
 * OS changes while on System. The root layout's inline script has
 * already applied the right class before paint; this only syncs the
 * selected segment after mount.
 */
export function ThemeToggle({ compact = false, iconsOnly = false }: { compact?: boolean; iconsOnly?: boolean }) {
  const [pref, setPref] = useState<ThemePreference>("system");

  useEffect(() => {
    const sync = () => setPref(parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)));
    sync();
    // Two instances (Settings + account menu) must never disagree:
    // a choice in one broadcasts to the other (#155 verifier).
    window.addEventListener("splitmojo-theme-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("splitmojo-theme-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.classList.toggle("dark", resolveTheme(pref, media.matches) === "dark");
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [pref]);

  const choose = (next: ThemePreference) => {
    setPref(next);
    try {
      if (next === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Private mode: theme still applies for this session.
    }
    window.dispatchEvent(new Event("splitmojo-theme-change"));
  };

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={`flex rounded-xl bg-neutral-100 p-1 ${iconsOnly ? "w-auto" : compact ? "w-full" : "w-full max-w-xs"}`}
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={pref === option.value}
          aria-label={iconsOnly ? `${option.label} theme` : undefined}
          title={iconsOnly ? `${option.label} theme` : undefined}
          onClick={() => choose(option.value)}
          className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
            iconsOnly ? "min-w-11 px-2" : "flex-1 px-3 md:min-h-9"
          } ${pref === option.value ? "bg-raised text-ink shadow-sm" : "text-neutral-500 hover:text-ink"}`}
        >
          {iconsOnly ? <ThemeIcon value={option.value} /> : option.label}
        </button>
      ))}
    </div>
  );
}
