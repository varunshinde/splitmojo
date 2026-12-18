import { isSupportedCurrency, RATE_SCALE, STATIC_RATES, type RateTable } from "./currency";

// Live exchange rates for settle-time conversion (#126). Server-side
// only: the rate the user sees is the rate the server records, and the
// client never supplies a rate. Source is Frankfurter (ECB daily
// reference rates, free, no key). The ECB covers only part of the
// registry (#185), so live rates override the static table per
// currency: an uncovered currency (AED, TWD, PKR, ...) keeps its
// built-in estimate and is labeled as such — never presented as live,
// and one missing rate never fails the whole table. Daily in-memory
// cache; any failure degrades to the static table, always labeled
// approximate — settling is never blocked.

export interface RateQuote {
  rates: RateTable;
  /** True when at least one rate came from the live provider. */
  live: boolean;
  /** Codes whose USD rate in `rates` is live (USD itself is exact). */
  liveCurrencies: string[];
  /** Literal source label for disclosure copy. */
  source: string;
  /** Reference date YYYY-MM-DD when the provider gave one. */
  date: string | null;
}

export const FALLBACK_QUOTE: RateQuote = {
  rates: STATIC_RATES,
  live: false,
  liveCurrencies: [],
  source: "built-in estimate",
  date: null,
};

/** Registry currencies the ECB publishes reference rates for. */
export const ECB_COVERED_CODES = [
  "AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD",
  "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK",
  "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "ZAR",
] as const;

const PROVIDER_URL =
  `https://api.frankfurter.app/latest?from=USD&to=${ECB_COVERED_CODES.join(",")}`;

/** Merge USD-based provider rates (decimal numbers, e.g. { EUR: 0.92 })
 *  over the static table, per currency. Cross pairs pivot through USD
 *  in convertCurrency. Returns null when no usable rate is present, so
 *  a malformed payload degrades to the labeled fallback instead of a
 *  half-live table claiming to be live. */
export function rateTableFromUsdRates(
  usdRates: Record<string, unknown>,
): { rates: RateTable; liveCurrencies: string[] } | null {
  const rates: RateTable = { ...STATIC_RATES };
  const liveCurrencies: string[] = [];
  for (const [code, rate] of Object.entries(usdRates)) {
    if (!isSupportedCurrency(code) || code === "USD") continue;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) continue;
    rates[`USD->${code}`] = Math.round(rate * RATE_SCALE);
    rates[`${code}->USD`] = Math.round(RATE_SCALE / rate);
    liveCurrencies.push(code);
  }
  if (liveCurrencies.length === 0) return null;
  return { rates, liveCurrencies };
}

/** Parse a Frankfurter response body into a quote; null if malformed. */
export function parseProviderQuote(body: unknown): RateQuote | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { rates?: unknown; date?: unknown };
  if (!b.rates || typeof b.rates !== "object") return null;
  const merged = rateTableFromUsdRates(b.rates as Record<string, unknown>);
  if (!merged) return null;
  const date =
    typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date)
      ? b.date
      : null;
  return {
    rates: merged.rates,
    live: true,
    liveCurrencies: merged.liveCurrencies,
    source: "ECB via Frankfurter",
    date,
  };
}

/** True when converting between these two codes uses only live rates
 *  (USD is the pivot and exact). Otherwise at least one leg is the
 *  built-in estimate and copy/storage must say so. */
export function quoteIsLiveFor(quote: RateQuote, from: string, to: string): boolean {
  const covered = (code: string) => code === "USD" || quote.liveCurrencies.includes(code);
  return quote.live && covered(from) && covered(to);
}

let cache: { day: string; quote: RateQuote } | null = null;

/** Today's quote: live provider first (3s timeout), labeled fallback
 *  on any failure. Cached per UTC day per server instance. */
export async function getRateQuote(
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<RateQuote> {
  const day = now.toISOString().slice(0, 10);
  if (cache && cache.day === day) return cache.quote;
  let quote = FALLBACK_QUOTE;
  try {
    const res = await fetchImpl(PROVIDER_URL, {
      signal: AbortSignal.timeout(3000),
      headers: { accept: "application/json" },
    });
    if (res.ok) {
      const parsed = parseProviderQuote(await res.json());
      if (parsed) quote = parsed;
    }
  } catch {
    // Network/timeout/parse failure: labeled fallback, never block.
  }
  // Cache only live quotes for the day; a transient failure retries on
  // the next settle instead of pinning the estimate until midnight.
  if (quote.live) cache = { day, quote };
  return quote;
}

/** Effective ledger->paid major-to-major rate, scaled by RATE_SCALE,
 *  for disclosure and storage. Derived from the rate table directly
 *  (not a probe conversion) so minor-unit exponents (#185) can never
 *  skew the disclosed rate. */
export function effectiveRateScaled(
  from: string,
  to: string,
  rates: RateTable,
): number {
  if (from === to) return RATE_SCALE;
  // Derive from the USD legs like convertCurrency, so the disclosed
  // rate is the rate actually applied (reciprocal legs are rounded).
  const usdToFrom = rates[`USD->${from}`];
  const usdToTo = rates[`USD->${to}`];
  if (usdToFrom !== undefined && usdToTo !== undefined) {
    // round((usdToTo / usdToFrom) * RATE_SCALE), BigInt-exact.
    const numerator = BigInt(usdToTo) * BigInt(RATE_SCALE);
    const denominator = BigInt(usdToFrom);
    return Number((numerator * 2n + denominator) / (denominator * 2n));
  }
  const direct = rates[`${from}->${to}`];
  if (direct !== undefined) return direct;
  throw new Error(`no rate for ${from}->${to}`);
}

/** "1 EUR = 1.087 USD", "1 JPY = 0.006452 USD", "1 USD = 25,500 VND" —
 *  enough significant digits that a small rate never reads as 0. */
export function formatRateLine(from: string, to: string, rateScaled: number): string {
  const rate = rateScaled / RATE_SCALE;
  let text: string;
  if (rate >= 100) {
    text = rate.toLocaleString("en-US", { maximumFractionDigits: 2 });
  } else if (rate >= 0.01) {
    text = rate.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".0");
  } else {
    text = rate.toPrecision(4).replace(/0+$/, "").replace(/\.$/, ".0");
  }
  return `1 ${from} = ${text} ${to}`;
}

/** Split a total paid amount across settlement legs proportionally to
 *  their ledger amounts, largest-remainder, so per-leg paid amounts
 *  sum exactly to the total the user saw. */
export function allocatePaidAmounts(
  totalPaidCents: number,
  legCents: number[],
): number[] {
  const totalLeg = legCents.reduce((a, b) => a + b, 0);
  if (totalLeg <= 0) return legCents.map(() => 0);
  const exact = legCents.map((c) => (totalPaidCents * c) / totalLeg);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = totalPaidCents - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i] += 1;
    remainder -= 1;
  }
  return floors;
}
