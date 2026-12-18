/**
 * Theme preference (#155): Light / Dark / System, default System.
 * The choice persists in localStorage; an inline script in the root
 * layout applies the resolved class before first paint so there is
 * never a flash of the wrong theme. This module is the pure logic
 * both sides share (and unit tests pin).
 */
export type ThemePreference = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "splitmojo-theme";

export function parseThemePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** Resolve a preference to the concrete theme to render. */
export function resolveTheme(pref: ThemePreference, systemPrefersDark: boolean): "light" | "dark" {
  if (pref === "system") return systemPrefersDark ? "dark" : "light";
  return pref;
}

/**
 * Pre-hydration script body (inlined in <head>). Keep in sync with
 * parseThemePreference/resolveTheme above: stored light/dark wins,
 * anything else follows the OS. Wrapped so a storage failure (private
 * mode) can never block rendering.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");var dark=p==="dark"||(p!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);if(dark)document.documentElement.classList.add("dark");}catch(e){}})();`;
