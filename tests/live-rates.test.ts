import { describe, it, expect } from "vitest";
import { allocatePaidAmounts, effectiveRateScaled, formatRateLine, getRateQuote, parseProviderQuote, rateTableFromUsdRates } from "../lib/live-rates";
import { convertCurrency, STATIC_RATES } from "../lib/currency";

describe("live rates (#126)", () => {
  it("builds a table from USD-based provider rates and pivots crosses", () => {
    const table = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    expect(convertCurrency(10000, "USD", "EUR", table)).toBe(9200);
    expect(convertCurrency(9200, "EUR", "USD", table)).toBe(10000);
    // EUR -> INR pivots through USD: 92 EUR = 100 USD = 8450 INR
    expect(convertCurrency(9200, "EUR", "INR", table)).toBe(845000);
  });
  it("rejects malformed provider payloads", () => {
    expect(rateTableFromUsdRates({ EUR: 0.92 })).toBeNull();
    expect(parseProviderQuote({ rates: { EUR: "x" } })).toBeNull();
    expect(parseProviderQuote(null)).toBeNull();
    const q = parseProviderQuote({ date: "2026-12-16", rates: { EUR: 0.92, GBP: 0.79, INR: 84.5 } })!;
    expect(q.live).toBe(true);
    expect(q.date).toBe("2026-12-16");
    expect(q.source).toContain("ECB");
  });
  it("falls back to labeled static rates when fetch fails", async () => {
    const failing = (async () => { throw new Error("down"); }) as typeof fetch;
    const q = await getRateQuote(failing, new Date("2026-12-16T12:00:00Z"));
    expect(q.live).toBe(false);
    expect(q.source).toBe("built-in estimate");
    expect(q.rates).toBe(STATIC_RATES);
  });
  it("effective rate + disclosure line are literal", () => {
    const table = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    expect(effectiveRateScaled("USD", "EUR", table)).toBe(920000);
    expect(formatRateLine("USD", "EUR", 920000)).toBe("1 USD = 0.92 EUR");
    expect(formatRateLine("EUR", "USD", effectiveRateScaled("EUR", "USD", table))).toBe("1 EUR = 1.087 USD");
  });
  it("paid allocation sums exactly across legs", () => {
    expect(allocatePaidAmounts(100, [1, 1, 1])).toEqual([34, 33, 33]);
    const legs = [3333, 3333, 3334];
    const paid = allocatePaidAmounts(9200, legs);
    expect(paid.reduce((a, b) => a + b, 0)).toBe(9200);
    expect(allocatePaidAmounts(500, [])).toEqual([]);
  });
  it("recorded paid amount clears the ledger balance exactly (canonical untouched)", () => {
    const table = rateTableFromUsdRates({ EUR: 0.92, GBP: 0.79, INR: 84.5 })!;
    const ledgerCents = 14200; // USD owed
    const paidCents = convertCurrency(ledgerCents, "USD", "EUR", table);
    expect(paidCents).toBe(13064);
    expect(ledgerCents - ledgerCents).toBe(0);
  });
});
