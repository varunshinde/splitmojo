import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  amountStep, convertCurrency, currencyDecimals, isSupportedCurrency,
  maxMinorFor, MAX_MINOR_UNITS, minorToInputText, STATIC_RATES, SUPPORTED_CURRENCIES,
} from "../lib/currency";
import { formatCompactAmount, formatMoney, formatMoneySymbol } from "../lib/format";
import { parseAmountCents, parseCurrency, parseExactMinor } from "../lib/validate";
import { checkSettleAmount } from "../lib/settle";
import { splitPreview } from "../lib/split-preview";
import { computeSplit } from "../lib/splits";

describe("currency registry (#185)", () => {
  it("has 50 currencies with unique codes and unique compact symbols", () => {
    expect(SUPPORTED_CURRENCIES).toHaveLength(50);
    expect(new Set(SUPPORTED_CURRENCIES.map((c) => c.code)).size).toBe(50);
    expect(new Set(SUPPORTED_CURRENCIES.map((c) => c.symbol)).size).toBe(50);
    for (const c of SUPPORTED_CURRENCIES) {
      expect(c.name.length).toBeGreaterThan(2);
      expect(c.symbol.trim().length).toBeGreaterThan(0);
      expect([0, 2, 3]).toContain(c.decimals);
      expect(c.usdRate).toBeGreaterThan(0);
      expect(STATIC_RATES[`USD->${c.code}`]).toBeGreaterThan(0);
    }
  });

  it("keeps the original four static rates byte-identical", () => {
    expect(STATIC_RATES["USD->EUR"]).toBe(800_000);
    expect(STATIC_RATES["EUR->USD"]).toBe(1_250_000);
    expect(STATIC_RATES["USD->GBP"]).toBe(800_000);
    expect(STATIC_RATES["USD->INR"]).toBe(83_000_000);
    expect(STATIC_RATES["INR->USD"]).toBe(12_048);
    expect(convertCurrency(10000, "EUR", "GBP")).toBe(10000);
  });

  it("zero- and three-decimal currencies carry the right exponent", () => {
    for (const code of ["JPY", "KRW", "VND", "CLP", "ISK"]) {
      expect(currencyDecimals(code), code).toBe(0);
      expect(amountStep(code)).toBe("1");
    }
    for (const code of ["KWD", "BHD", "OMR"]) {
      expect(currencyDecimals(code), code).toBe(3);
      expect(amountStep(code)).toBe("0.001");
    }
    expect(amountStep("USD")).toBe("0.01");
    expect(isSupportedCurrency("JPY")).toBe(true);
    expect(parseCurrency(" jpy ")).toBe("JPY");
    expect(() => parseCurrency("ZZZ")).toThrow(/not a supported/);
  });
});

describe("parse + format round-trip per currency (#185)", () => {
  it("every currency round-trips minor -> input text -> minor", () => {
    for (const c of SUPPORTED_CURRENCIES) {
      for (const minor of [1, 5, 100, 12345, 100000, 123456789]) {
        if (minor > maxMinorFor(c.code)) continue;
        const text = minorToInputText(minor, c.code);
        expect(parseAmountCents(text, c.code), `${c.code} ${text}`).toBe(minor);
      }
    }
  });

  it("formats with the currency's own decimals", () => {
    expect(formatMoney(12000, "JPY")).toBe("JPY 12,000");
    expect(formatMoney(-12000, "JPY")).toBe("-JPY 12,000");
    expect(formatMoney(1234567, "KRW")).toBe("KRW 1,234,567");
    expect(formatMoney(1234, "KWD")).toBe("KWD 1.234");
    expect(formatMoney(1000, "KWD")).toBe("KWD 1.000");
    expect(formatMoney(614, "USD")).toBe("USD 6.14");
    expect(formatMoneySymbol(12000, "JPY")).toBe("JP¥12,000");
    expect(formatMoneySymbol(12000, "CNY")).toBe("CN¥120.00");
    expect(formatMoneySymbol(614, "CAD")).toBe("CA$6.14");
    expect(formatMoneySymbol(614, "AUD")).toBe("A$6.14");
    expect(formatMoneySymbol(-614, "SEK")).toBe("-SEK 6.14");
    expect(formatMoneySymbol(100, "XYZ")).toBe("XYZ 1.00");
  });

  it("rejects sub-minor-unit input instead of rounding it away", () => {
    expect(parseAmountCents("12000", "JPY")).toBe(12000);
    expect(parseAmountCents("12000.0", "JPY")).toBe(12000);
    expect(() => parseAmountCents("12000.5", "JPY")).toThrow(/no decimal places/);
    expect(() => parseAmountCents("100.5", "KRW")).toThrow();
    expect(parseAmountCents("1.234", "KWD")).toBe(1234);
    expect(() => parseAmountCents("1.2345", "KWD")).toThrow(/at most 3 decimal/);
    expect(() => parseAmountCents("12.345", "USD")).toThrow();
    expect(parseAmountCents("1,234,567", "JPY")).toBe(1234567);
    expect(parseExactMinor("", "JPY")).toBe(0);
    expect(parseExactMinor("0", "KWD")).toBe(0);
    expect(() => parseExactMinor("-5", "JPY")).toThrow();
  });

  it("caps are per currency and below the Int storage limit", () => {
    expect(maxMinorFor("USD")).toBe(100_000_000);
    expect(maxMinorFor("JPY")).toBe(155_000_000);
    for (const c of SUPPORTED_CURRENCIES) {
      expect(maxMinorFor(c.code), c.code).toBeLessThanOrEqual(MAX_MINOR_UNITS);
      expect(maxMinorFor(c.code), c.code).toBeLessThan(2_147_483_647);
    }
    // A normal large-denomination expense fits; an absurd one rejects
    // with the limit named in that currency.
    expect(parseAmountCents("500000", "IDR")).toBe(50_000_000);
    expect(parseAmountCents("2000000", "VND")).toBe(2_000_000);
    expect(() => parseAmountCents("99999999999", "VND")).toThrow(/VND/);
    expect(() => parseAmountCents("2000000", "USD")).toThrow(/USD/);
  });

  it("compact chart amounts use whole units of the currency", () => {
    expect(formatCompactAmount(12000, "JPY")).toBe("12,000");
    expect(formatCompactAmount(123456, "USD")).toBe("1,235");
    expect(formatCompactAmount(40, "USD")).toBe("<1");
    expect(formatCompactAmount(0, "JPY")).toBe("0");
  });
});

describe("conversion across decimals (#185)", () => {
  it("applies the exponent factor exactly once", () => {
    // ¥15,500 = $100.00 at the static 155 rate.
    expect(convertCurrency(15500, "JPY", "USD")).toBe(10000);
    expect(convertCurrency(10000, "USD", "JPY")).toBe(15500);
    // ¥12,000 -> EUR: 12000/155 * 0.8 = €61.94 (rounded once).
    expect(convertCurrency(12000, "JPY", "EUR")).toBe(6194);
    // $100 -> KWD 30.800 (3 decimals); back exactly.
    expect(convertCurrency(10000, "USD", "KWD")).toBe(30800);
    expect(convertCurrency(30800, "KWD", "USD")).toBe(10000);
    // Large-denomination reciprocals stay exact (no 1% reciprocal loss).
    expect(convertCurrency(25500, "VND", "USD")).toBe(100);
    expect(convertCurrency(1_600_000, "IDR", "USD")).toBe(100);
    expect(convertCurrency(145000, "KRW", "USD")).toBe(10000);
  });

  it("negative balances convert symmetrically", () => {
    expect(convertCurrency(-15500, "JPY", "USD")).toBe(-10000);
    expect(convertCurrency(-12000, "JPY", "EUR")).toBe(-6194);
    expect(convertCurrency(0, "JPY", "USD")).toBe(0);
  });

  it("every currency converts to USD and back within a minor unit or two", () => {
    for (const c of SUPPORTED_CURRENCIES) {
      const usd = convertCurrency(10000, "USD", c.code);
      const back = convertCurrency(usd, c.code, "USD");
      expect(Math.abs(back - 10000), c.code).toBeLessThanOrEqual(2);
    }
  });
});

describe("settle + split in zero-decimal currency (#185)", () => {
  it("settle check is whole-yen and clears exactly", () => {
    const exact = checkSettleAmount("12000", 12000, "JPY");
    expect(exact).toMatchObject({ ok: true, cents: 12000, kind: "exact", remainingCents: 0 });
    const fractional = checkSettleAmount("12000.5", 12000, "JPY");
    expect(fractional.ok).toBe(false);
    if (!fractional.ok) expect(fractional.error).toMatch(/whole amount/);
    const partial = checkSettleAmount("5000", 12000, "JPY");
    expect(partial).toMatchObject({ ok: true, kind: "partial", remainingCents: 7000 });
  });

  it("exact split preview sums in yen and rejects fractional yen", () => {
    const ok = splitPreview({
      amountCents: 12000, mode: "exact", participantIds: ["a", "b"],
      values: { a: "7000", b: "5000" }, currency: "JPY",
    });
    expect(ok.error).toBeNull();
    expect(ok.shares.reduce((s, x) => s + x.amountOwedInCents, 0)).toBe(12000);
    const bad = splitPreview({
      amountCents: 12000, mode: "exact", participantIds: ["a", "b"],
      values: { a: "7000.5", b: "4999.5" }, currency: "JPY",
    });
    expect(bad.error).toMatch(/whole JPY/);
    const short = splitPreview({
      amountCents: 12000, mode: "exact", participantIds: ["a", "b"],
      values: { a: "7000", b: "4000" }, currency: "JPY",
    });
    expect(short.error).toBe("1,000 still needs to be assigned.");
  });

  it("equal split of an odd yen amount conserves the total", () => {
    const shares = computeSplit(10001, "equal", ["a", "b", "c"]);
    expect(shares.reduce((s, x) => s + x.amountOwedInCents, 0)).toBe(10001);
  });
});

describe("picker + form wiring (#185)", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  it("CurrencySelect is searchable, submits a real field, 44px rows", () => {
    const src = read("components/CurrencySelect.tsx");
    expect(src).toContain('type="hidden"');
    expect(src).toContain('role="listbox"');
    expect(src).toContain("Search code, name, or symbol");
    expect(src).toContain("min-h-11");
    expect(src).toContain("POPULAR_CURRENCY_CODES");
    expect(src).not.toContain("formatMoneySymbol");
  });

  it("amount inputs use the currency step, not a hardcoded 0.01", () => {
    for (const file of [
      "components/AddExpenseForm.tsx",
      "components/EditExpenseForm.tsx",
      "components/GroupExpenseForm.tsx",
      "components/SettleRitual.tsx",
      "components/SplitControls.tsx",
      "components/ScannedItems.tsx",
      "components/ReceiptScanner.tsx",
    ]) {
      expect(read(file), file).toContain("amountStep(");
      expect(read(file), file).not.toContain('step="0.01"');
    }
  });

  it("settle pay-in uses the searchable picker with honest rate labeling", () => {
    const src = read("components/SettleRitual.tsx");
    expect(src).toContain("<CurrencySelect");
    expect(src).toContain("quoteIsLiveFor");
    expect(src).toContain("built-in estimate, approximate");
  });
});
