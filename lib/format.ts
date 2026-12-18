// Display helpers shared by server components.
import { currencyDecimals, currencyInfo, minorPerMajor, SUPPORTED_CURRENCIES } from "./currency";

function moneyParts(cents: number, currency: string): { sign: string; digits: string } {
  const decimals = currencyDecimals(currency);
  const scale = minorPerMajor(currency);
  const abs = Math.abs(cents);
  // Thousands grouping (#131), pinned en-US like formatCompactAmount so
  // server/client render identically; uniform across currencies so
  // mixed lists align in one grouping system. Fraction digits follow
  // the currency (#185): none for JPY/KRW, three for KWD/BHD/OMR.
  const whole = Math.floor(abs / scale).toLocaleString("en-US");
  const digits = decimals === 0
    ? whole
    : `${whole}.${String(abs % scale).padStart(decimals, "0")}`;
  return { sign: cents < 0 ? "-" : "", digits };
}

/**
 * Canonical amount with ISO code ("-USD 1,234.56", "JPY 12,000"). Used
 * wherever the user decides, confirms, or hears the amount:
 * aria-labels, confirm dialogs, pickers, forms, settings, conversion
 * disclosure, prose.
 */
export function formatMoney(cents: number, currency = "USD"): string {
  const { sign, digits } = moneyParts(cents, currency);
  return `${sign}${currency} ${digits}`;
}

/** Compact symbol prefix per supported currency (lib/currency.ts
 *  registry); every prefix is unique across the set (#184/#185), so a
 *  symbol can only mean one currency — CA$ is never USD, JP¥ never CNY. */
export const CURRENCY_SYMBOLS: Record<string, string> = Object.fromEntries(
  SUPPORTED_CURRENCIES.map((c) => [c.code, c.symbol]),
);

/**
 * Compact amount with currency symbol ("-$1,234.56", "-JP¥12,000") for
 * space-tight scanned displays (#184): coin center pills,
 * member/avatar coin labels, mini-coin rows, tight balance/settle
 * rows. Sign sits before the symbol; exact minor units and grouping
 * match formatMoney. Unknown codes fall back to the ISO form — never
 * guess a symbol.
 */
export function formatMoneySymbol(cents: number, currency = "USD"): string {
  const info = currencyInfo(currency);
  if (!info) return formatMoney(cents, currency);
  const { sign, digits } = moneyParts(cents, currency);
  return `${sign}${info.symbol}${digits}`;
}

/**
 * Compact amount for tight chart labels (six month columns on a phone):
 * whole units, rounded, no currency code — the surrounding copy states
 * the currency once, and exact values stay in aria-label/title text.
 * Six full "USD nnn.nn" labels cannot fit a 390px row (#77); these can:
 * 55, 747, 12,345, and 123k / 1.2M for very large months so a label
 * can never grow wide enough to overlap its neighbor. Whole units are
 * per the currency's minor-unit exponent (#185): JPY minor units are
 * already whole yen.
 */
export function formatCompactAmount(cents: number, currency = "USD"): string {
  if (cents === 0) return "0";
  const sign = cents < 0 ? "-" : "";
  const units = Math.round(Math.abs(cents) / minorPerMajor(currency));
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
