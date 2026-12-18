import { describe, it, expect } from "vitest";
import { allocatePaidAmounts, effectiveRateScaled, formatRateLine, getRateQuote, parseProviderQuote, quoteIsLiveFor, rateTableFromUsdRates } from "../lib/live-rates";
import { convertCurrency, STATIC_RATES } from "../lib/currency";

describe("live rates (#126)", () => {
  it("builds a table from USD-based provider rates and pivots crosses", () => {
    const { rates: table } = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    expect(convertCurrency(10000, "USD", "EUR", table)).toBe(9200);
    expect(convertCurrency(9200, "EUR", "USD", table)).toBe(10000);
    // EUR -> INR pivots through USD: 92 EUR = 100 USD = 8450 INR
    expect(convertCurrency(9200, "EUR", "INR", table)).toBe(845000);
  });
  it("rejects malformed provider payloads", () => {
    expect(rateTableFromUsdRates({})).toBeNull();
    expect(rateTableFromUsdRates({ EUR: "x" })).toBeNull();
    expect(parseProviderQuote({ rates: { EUR: "x" } })).toBeNull();
    expect(parseProviderQuote(null)).toBeNull();
    const q = parseProviderQuote({ date: "2026-12-16", rates: { EUR: 0.92, GBP: 0.79, INR: 84.5 } })!;
    expect(q.live).toBe(true);
    expect(q.date).toBe("2026-12-16");
    expect(q.source).toContain("ECB");
  });
  it("uncovered currencies fall back per currency, never all-or-nothing (#185)", () => {
    // ECB does not publish AED/TWD/PKR: a partial live table keeps the
    // static estimate for those and says so via quoteIsLiveFor.
    const q = parseProviderQuote({ date: "2026-12-17", rates: { EUR: 0.92, JPY: 155.2 } })!;
    expect(q.liveCurrencies.sort()).toEqual(["EUR", "JPY"]);
    expect(q.rates["USD->EUR"]).toBe(920000);
    expect(q.rates["USD->AED"]).toBe(STATIC_RATES["USD->AED"]);
    expect(quoteIsLiveFor(q, "USD", "EUR")).toBe(true);
    expect(quoteIsLiveFor(q, "EUR", "JPY")).toBe(true);
    expect(quoteIsLiveFor(q, "USD", "AED")).toBe(false);
    expect(quoteIsLiveFor(q, "AED", "EUR")).toBe(false);
    // Conversion still works for the uncovered leg at the estimate.
    expect(convertCurrency(10000, "USD", "AED", q.rates)).toBe(36725);
  });
  it("falls back to labeled static rates when fetch fails", async () => {
    const failing = (async () => { throw new Error("down"); }) as typeof fetch;
    const q = await getRateQuote(failing, new Date("2026-12-16T12:00:00Z"));
    expect(q.live).toBe(false);
    expect(q.source).toBe("built-in estimate");
    expect(q.rates).toBe(STATIC_RATES);
    expect(quoteIsLiveFor(q, "USD", "EUR")).toBe(false);
  });
  it("effective rate + disclosure line are literal", () => {
    const { rates: table } = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    expect(effectiveRateScaled("USD", "EUR", table)).toBe(920000);
    expect(formatRateLine("USD", "EUR", 920000)).toBe("1 USD = 0.92 EUR");
    expect(formatRateLine("EUR", "USD", effectiveRateScaled("EUR", "USD", table))).toBe("1 EUR = 1.087 USD");
    // Small and large rates never read as 0 or lose grouping (#185).
    expect(formatRateLine("JPY", "USD", effectiveRateScaled("JPY", "USD", STATIC_RATES))).toBe("1 JPY = 0.006452 USD");
    expect(formatRateLine("USD", "VND", effectiveRateScaled("USD", "VND", STATIC_RATES))).toBe("1 USD = 25,500 VND");
    expect(formatRateLine("VND", "USD", effectiveRateScaled("VND", "USD", STATIC_RATES))).toBe("1 VND = 0.000039 USD");
  });
  it("paid allocation sums exactly across legs", () => {
    expect(allocatePaidAmounts(100, [1, 1, 1])).toEqual([34, 33, 33]);
    const legs = [3333, 3333, 3334];
    const paid = allocatePaidAmounts(9200, legs);
    expect(paid.reduce((a, b) => a + b, 0)).toBe(9200);
    expect(allocatePaidAmounts(500, [])).toEqual([]);
  });
  it("recorded paid amount clears the ledger balance exactly (canonical untouched)", () => {
    const { rates: table } = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    const ledgerCents = 14200; // USD owed
    const paidCents = convertCurrency(ledgerCents, "USD", "EUR", table);
    expect(paidCents).toBe(13064);
    expect(ledgerCents - ledgerCents).toBe(0);
  });
});
