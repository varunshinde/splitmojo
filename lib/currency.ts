// Currency registry + conversion with scaled-integer rates (rate * 1_000_000).
// No floats in conversion math (BigInt core). Settle-time live rates live
// in lib/live-rates.ts; balances always convert at the static table.
export const RATE_SCALE = 1_000_000;

export interface CurrencyInfo {
  code: string;
  name: string;
  /** Compact-display prefix. Unique across the registry (#184 rule):
   *  shared symbols are disambiguated (CA$, JP¥) and currencies with no
   *  unique Latin symbol use their ISO code plus a space (SEK , AED ). */
  symbol: string;
  /** Minor-unit exponent: 2 for cents/paise, 0 for yen/won, 3 for fils.
   *  Stored amounts are integer minor units in every currency. */
  decimals: 0 | 2 | 3;
  /** Static fallback: units of this currency per 1 USD (approximate,
   *  labeled as an estimate wherever a converted figure is shown). */
  usdRate: number;
}

/** The currencies balances can be converted between (#185: 50 total).
 *  Every currency field validates against this list so an unconvertible
 *  code can never be saved and poison balance pages (ux-audit #100).
 *  USD/EUR/GBP/INR static rates are the original seeded values, kept
 *  unchanged so existing converted balances do not move. */
export const SUPPORTED_CURRENCIES: readonly CurrencyInfo[] = [
  { code: "USD", name: "US Dollar", symbol: "$", decimals: 2, usdRate: 1 },
  { code: "EUR", name: "Euro", symbol: "€", decimals: 2, usdRate: 0.8 },
  { code: "GBP", name: "British Pound", symbol: "£", decimals: 2, usdRate: 0.8 },
  { code: "INR", name: "Indian Rupee", symbol: "₹", decimals: 2, usdRate: 83 },
  { code: "JPY", name: "Japanese Yen", symbol: "JP¥", decimals: 0, usdRate: 155 },
  { code: "CNY", name: "Chinese Yuan", symbol: "CN¥", decimals: 2, usdRate: 7.2 },
  { code: "AUD", name: "Australian Dollar", symbol: "A$", decimals: 2, usdRate: 1.55 },
  { code: "CAD", name: "Canadian Dollar", symbol: "CA$", decimals: 2, usdRate: 1.4 },
  { code: "CHF", name: "Swiss Franc", symbol: "CHF ", decimals: 2, usdRate: 0.88 },
  { code: "HKD", name: "Hong Kong Dollar", symbol: "HK$", decimals: 2, usdRate: 7.8 },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$", decimals: 2, usdRate: 1.34 },
  { code: "NZD", name: "New Zealand Dollar", symbol: "NZ$", decimals: 2, usdRate: 1.7 },
  { code: "KRW", name: "South Korean Won", symbol: "₩", decimals: 0, usdRate: 1450 },
  { code: "BRL", name: "Brazilian Real", symbol: "R$", decimals: 2, usdRate: 5.4 },
  { code: "MXN", name: "Mexican Peso", symbol: "MX$", decimals: 2, usdRate: 18.5 },
  { code: "ZAR", name: "South African Rand", symbol: "R", decimals: 2, usdRate: 18 },
  { code: "AED", name: "UAE Dirham", symbol: "AED ", decimals: 2, usdRate: 3.6725 },
  { code: "SAR", name: "Saudi Riyal", symbol: "SAR ", decimals: 2, usdRate: 3.75 },
  { code: "QAR", name: "Qatari Riyal", symbol: "QAR ", decimals: 2, usdRate: 3.64 },
  { code: "KWD", name: "Kuwaiti Dinar", symbol: "KWD ", decimals: 3, usdRate: 0.308 },
  { code: "BHD", name: "Bahraini Dinar", symbol: "BHD ", decimals: 3, usdRate: 0.376 },
  { code: "OMR", name: "Omani Rial", symbol: "OMR ", decimals: 3, usdRate: 0.385 },
  { code: "THB", name: "Thai Baht", symbol: "฿", decimals: 2, usdRate: 34 },
  { code: "MYR", name: "Malaysian Ringgit", symbol: "RM", decimals: 2, usdRate: 4.2 },
  { code: "IDR", name: "Indonesian Rupiah", symbol: "Rp", decimals: 2, usdRate: 16000 },
  { code: "PHP", name: "Philippine Peso", symbol: "₱", decimals: 2, usdRate: 58 },
  { code: "VND", name: "Vietnamese Dong", symbol: "₫", decimals: 0, usdRate: 25500 },
  { code: "TWD", name: "Taiwan Dollar", symbol: "NT$", decimals: 2, usdRate: 31 },
  { code: "PKR", name: "Pakistani Rupee", symbol: "PKR ", decimals: 2, usdRate: 280 },
  { code: "BDT", name: "Bangladeshi Taka", symbol: "৳", decimals: 2, usdRate: 120 },
  { code: "LKR", name: "Sri Lankan Rupee", symbol: "LKR ", decimals: 2, usdRate: 300 },
  { code: "NPR", name: "Nepalese Rupee", symbol: "NPR ", decimals: 2, usdRate: 133 },
  { code: "PLN", name: "Polish Zloty", symbol: "zł", decimals: 2, usdRate: 4 },
  { code: "SEK", name: "Swedish Krona", symbol: "SEK ", decimals: 2, usdRate: 10.5 },
  { code: "NOK", name: "Norwegian Krone", symbol: "NOK ", decimals: 2, usdRate: 11 },
  { code: "DKK", name: "Danish Krone", symbol: "DKK ", decimals: 2, usdRate: 6.9 },
  { code: "CZK", name: "Czech Koruna", symbol: "Kč", decimals: 2, usdRate: 23 },
  { code: "HUF", name: "Hungarian Forint", symbol: "Ft", decimals: 2, usdRate: 390 },
  { code: "RON", name: "Romanian Leu", symbol: "lei", decimals: 2, usdRate: 4.6 },
  { code: "TRY", name: "Turkish Lira", symbol: "₺", decimals: 2, usdRate: 42 },
  { code: "ILS", name: "Israeli Shekel", symbol: "₪", decimals: 2, usdRate: 3.3 },
  { code: "EGP", name: "Egyptian Pound", symbol: "E£", decimals: 2, usdRate: 48 },
  { code: "NGN", name: "Nigerian Naira", symbol: "₦", decimals: 2, usdRate: 1550 },
  { code: "KES", name: "Kenyan Shilling", symbol: "KSh", decimals: 2, usdRate: 129 },
  { code: "ARS", name: "Argentine Peso", symbol: "AR$", decimals: 2, usdRate: 1450 },
  { code: "CLP", name: "Chilean Peso", symbol: "CL$", decimals: 0, usdRate: 950 },
  { code: "COP", name: "Colombian Peso", symbol: "CO$", decimals: 2, usdRate: 3900 },
  { code: "PEN", name: "Peruvian Sol", symbol: "S/", decimals: 2, usdRate: 3.4 },
  { code: "UAH", name: "Ukrainian Hryvnia", symbol: "₴", decimals: 2, usdRate: 42 },
  { code: "ISK", name: "Icelandic Krona", symbol: "ISK ", decimals: 0, usdRate: 138 },
];

/** Shown first in pickers, in this order; the rest follow A-Z by code. */
export const POPULAR_CURRENCY_CODES = ["USD", "EUR", "GBP", "INR", "JPY", "AUD", "CAD", "AED"] as const;

const BY_CODE = new Map(SUPPORTED_CURRENCIES.map((c) => [c.code, c]));

export function currencyInfo(code: string): CurrencyInfo | undefined {
  return BY_CODE.get(code);
}

export function isSupportedCurrency(code: string): boolean {
  return BY_CODE.has(code);
}

/** Minor-unit exponent for a code; unknown/legacy codes default to 2,
 *  the historical assumption, so old rows still render sanely. */
export function currencyDecimals(code: string): number {
  return BY_CODE.get(code)?.decimals ?? 2;
}

/** Minor units in one major unit (100 for USD, 1 for JPY, 1000 for KWD). */
export function minorPerMajor(code: string): number {
  return 10 ** currencyDecimals(code);
}

/** Hard storage ceiling for one amount: safely below the Postgres Int
 *  column limit (2,147,483,647) so no validated amount can overflow. */
export const MAX_MINOR_UNITS = 1_900_000_000;

/** Per-currency sanity cap: about USD 1,000,000 equivalent at the static
 *  rate, hard-capped at MAX_MINOR_UNITS for large-denomination
 *  currencies (IDR/VND/KRW). USD keeps its historical 100,000,000. */
export function maxMinorFor(code: string): number {
  const info = BY_CODE.get(code);
  if (!info) return 100_000_000;
  const equivalent = Math.floor(1_000_000 * info.usdRate * minorPerMajor(code));
  return Math.min(equivalent, MAX_MINOR_UNITS);
}

/** Input step/min text for an amount field in this currency:
 *  "1" for JPY, "0.01" for USD, "0.001" for KWD. */
export function amountStep(code: string): string {
  const decimals = currencyDecimals(code);
  return decimals === 0 ? "1" : `0.${"0".repeat(decimals - 1)}1`;
}

/** Plain major-unit text for an amount input's value (no grouping, no
 *  currency): 12345 USD minor -> "123.45", 12000 JPY -> "12000",
 *  1234 KWD minor -> "1.234". Exact inverse of the amount parser. */
export function minorToInputText(minor: number, code: string): string {
  const decimals = currencyDecimals(code);
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(minor));
  if (decimals === 0) return `${sign}${abs}`;
  const scale = 10 ** decimals;
  return `${sign}${Math.floor(abs / scale)}.${String(abs % scale).padStart(decimals, "0")}`;
}

export type RateTable = Record<string, number>; // key "FROM->TO" -> rateScaled (Int)

/** Static fallback table, generated from the registry: USD pairs only,
 *  crosses pivot through USD in convertCurrency. EUR/GBP/INR values are
 *  identical to the original hand-seeded table. */
export const STATIC_RATES: RateTable = (() => {
  const table: RateTable = { "USD->USD": RATE_SCALE };
  for (const c of SUPPORTED_CURRENCIES) {
    if (c.code === "USD") continue;
    table[`USD->${c.code}`] = Math.round(c.usdRate * RATE_SCALE);
    table[`${c.code}->USD`] = Math.round(RATE_SCALE / c.usdRate);
  }
  return table;
})();

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  // Round half up on magnitude; caller applies the sign.
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export function convertWithRate(amountInCents: number, rateScaled: number): number {
  if (!Number.isInteger(amountInCents) || !Number.isInteger(rateScaled)) throw new Error("amount and rate must be integers");
  const sign = amountInCents < 0 ? -1n : 1n;
  return Number(sign * divRoundHalfUp(BigInt(Math.abs(amountInCents)) * BigInt(rateScaled), BigInt(RATE_SCALE)));
}

/** Convert integer minor units between currencies at major-to-major
 *  scaled rates, applying the minor-unit exponent difference exactly
 *  once. BigInt core so large-denomination amounts (IDR/VND) times a
 *  scaled rate never lose precision; negative balances convert
 *  symmetrically. */
export function convertCurrency(amountInCents: number, from: string, to: string, rates: RateTable = STATIC_RATES): number {
  if (!Number.isInteger(amountInCents)) throw new Error("amount must be an integer");
  if (from === to) return amountInCents;
  // numerator/denominator = major-to-major rate, exact. Cross rates
  // derive rationally from the USD legs (USD->to)/(USD->from) rather
  // than the rounded reciprocal leg: at RATE_SCALE precision the
  // reciprocal of a large rate (VND 25,500, IDR 16,000) loses ~1%.
  const direct = rates[`${from}->${to}`];
  const usdToFrom = rates[`USD->${from}`];
  const usdToTo = rates[`USD->${to}`];
  let numerator: bigint;
  let denominator: bigint;
  if (from !== "USD" && to !== "USD" && direct !== undefined) {
    numerator = BigInt(direct);
    denominator = BigInt(RATE_SCALE);
  } else if (from === "USD" && usdToTo !== undefined) {
    numerator = BigInt(usdToTo);
    denominator = BigInt(RATE_SCALE);
  } else if (usdToFrom !== undefined && usdToTo !== undefined) {
    numerator = BigInt(usdToTo);
    denominator = BigInt(usdToFrom);
  } else if (direct !== undefined) {
    numerator = BigInt(direct);
    denominator = BigInt(RATE_SCALE);
  } else {
    throw new Error(`no rate for ${from}->${to}`);
  }
  const exponentDiff = currencyDecimals(to) - currencyDecimals(from);
  if (exponentDiff > 0) numerator *= 10n ** BigInt(exponentDiff);
  else if (exponentDiff < 0) denominator *= 10n ** BigInt(-exponentDiff);

  const sign = amountInCents < 0 ? -1n : 1n;
  const scaled = BigInt(Math.abs(amountInCents)) * numerator;
  return Number(sign * divRoundHalfUp(scaled, denominator));
}
