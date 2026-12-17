import { convertCurrency, RATE_SCALE, STATIC_RATES, type RateTable } from "./currency";

// Live exchange rates for settle-time conversion (#126). Server-side
// only: the rate the user sees is the rate the server records, and the
// client never supplies a rate. Source is Frankfurter (ECB daily
// reference rates, free, no key). Daily in-memory cache; any failure
// degrades to the built-in static table, always labeled approximate —
// settling is never blocked and a fallback is never presented as live.

export interface RateQuote {
  rates: RateTable;
  /** True when rates came from the live provider. */
  live: boolean;
  /** Literal source label for disclosure copy. */
  source: string;
  /** Reference date YYYY-MM-DD when the provider gave one. */
  date: string | null;
}

export const FALLBACK_QUOTE: RateQuote = {
  rates: STATIC_RATES,
  live: false,
  source: "built-in estimate",
  date: null,
};

const PROVIDER_URL =
  "https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,INR";

/** Build a full rate table from USD-based provider rates (decimal
 *  numbers, e.g. { EUR: 0.92 }). Cross pairs pivot through USD in
 *  convertCurrency. Returns null on any malformed/missing rate. */
export function rateTableFromUsdRates(
  usdRates: Record<string, unknown>,
): RateTable | null {
  const table: RateTable = { "USD->USD": RATE_SCALE };
  for (const code of ["EUR", "GBP", "INR"]) {
    const rate = usdRates[code];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
      return null;
    }
    table[`USD->${code}`] = Math.round(rate * RATE_SCALE);
    table[`${code}->USD`] = Math.round(RATE_SCALE / rate);
  }
  return table;
}

/** Parse a Frankfurter response body into a quote; null if malformed. */
export function parseProviderQuote(body: unknown): RateQuote | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { rates?: unknown; date?: unknown };
  if (!b.rates || typeof b.rates !== "object") return null;
  const rates = rateTableFromUsdRates(b.rates as Record<string, unknown>);
  if (!rates) return null;
  const date =
    typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date)
      ? b.date
      : null;
  return { rates, live: true, source: "ECB via Frankfurter", date };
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

/** Effective ledger->paid rate, scaled by RATE_SCALE, for disclosure
 *  and storage. Derived from a large conversion so pivot pairs get a
 *  single honest number. */
export function effectiveRateScaled(
  from: string,
  to: string,
  rates: RateTable,
): number {
  if (from === to) return RATE_SCALE;
  // 1,000,000 cents = 10,000 units; paidCents / 1e6 = rate, so
  // rate * RATE_SCALE === paidCents for this probe amount.
  return convertCurrency(1_000_000, from, to, rates);
}

/** "1 EUR = 1.084 USD" — rate trimmed to at most 4 decimal places. */
export function formatRateLine(from: string, to: string, rateScaled: number): string {
  const rate = rateScaled / RATE_SCALE;
  const text = rate
    .toFixed(4)
    .replace(/0+$/, "")
    .replace(/\.$/, ".0");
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
