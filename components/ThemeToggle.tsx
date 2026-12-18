"use client";

import { useEffect, useState } from "react";
import { parseThemePreference, resolveTheme, THEME_STORAGE_KEY, type ThemePreference } from "@/lib/theme";

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

/**
 * Light / Dark / System segmented control (#155). One shared control,
 * two entry points (Settings card + account menu) so they can never
 * drift. Applies immediately, persists to localStorage, and follows
 * OS changes while on System. The root layout's inline script has
 * already applied the right class before paint; this only syncs the
 * selected segment after mount.
 */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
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
      className={`flex rounded-xl bg-neutral-100 p-1 ${compact ? "w-full" : "w-full max-w-xs"}`}
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={pref === option.value}
          onClick={() => choose(option.value)}
          className={`min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-9 ${
            pref === option.value ? "bg-raised text-ink shadow-sm" : "text-neutral-500 hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
