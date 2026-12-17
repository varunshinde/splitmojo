// Display helpers shared by server components.
export function formatMoney(cents: number, currency = "USD"): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  // Thousands grouping (#131), pinned en-US like formatCompactAmount so
  // server/client render identically; uniform across currencies so
  // mixed lists align in one grouping system.
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}${currency} ${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * Compact amount for tight chart labels (six month columns on a phone):
 * whole units, rounded, no currency code — the surrounding copy states
 * the currency once, and exact values stay in aria-label/title text.
 * Six full "USD nnn.nn" labels cannot fit a 390px row (#77); these can:
 * 55, 747, 12,345, and 123k / 1.2M for very large months so a label
 * can never grow wide enough to overlap its neighbor.
 */
export function formatCompactAmount(cents: number): string {
  if (cents === 0) return "0";
  const sign = cents < 0 ? "-" : "";
  const units = Math.round(Math.abs(cents) / 100);
  if (units === 0) return `${sign}<1`;
  if (units < 100_000) return `${sign}${units.toLocaleString("en-US")}`;
  const scaled = units < 1_000_000 ? units / 1_000 : units / 1_000_000;
  const suffix = units < 1_000_000 ? "k" : "M";
  const text = scaled.toFixed(1).replace(/\.0$/, "");
  return `${sign}${text}${suffix}`;
}

const AVATAR_COLORS = [
  "bg-teal-600", "bg-emerald-600", "bg-cyan-600", "bg-sky-600",
  "bg-indigo-500", "bg-violet-500", "bg-rose-500", "bg-amber-600",
  "bg-lime-600", "bg-orange-500",
];

/** Deterministic avatar background class from a name/email string. */
export function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** Avatar initials live in lib/avatar.ts; re-exported for existing imports. */
export { initialsFor as initials } from "./avatar";
