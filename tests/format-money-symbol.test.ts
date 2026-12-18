import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { coinPillFontSize, coinTextEmWidth } from "@/lib/coin-pill";

// #184: currency symbols in compact displays (coin pills, avatar/member
// coins, mini coins, tight rows); ISO codes stay where the user decides,
// confirms, or hears the amount (aria, confirms, pickers, disclosure).
describe("formatMoneySymbol (#184)", () => {
  it("uses the symbol for each supported currency", () => {
    expect(formatMoneySymbol(614, "USD")).toBe("$6.14");
    expect(formatMoneySymbol(614, "EUR")).toBe("€6.14");
    expect(formatMoneySymbol(614, "GBP")).toBe("£6.14");
    expect(formatMoneySymbol(614, "INR")).toBe("₹6.14");
    expect(formatMoneySymbol(614)).toBe("$6.14");
  });

  it("sign sits before the symbol, never after it", () => {
    expect(formatMoneySymbol(-614, "USD")).toBe("-$6.14");
    expect(formatMoneySymbol(-614, "INR")).toBe("-₹6.14");
    expect(formatMoneySymbol(0, "EUR")).toBe("€0.00");
  });

  it("keeps exact cents and en-US thousands grouping like formatMoney", () => {
    expect(formatMoneySymbol(1234567, "USD")).toBe("$12,345.67");
    expect(formatMoneySymbol(100000005, "INR")).toBe("₹1,000,000.05");
    expect(formatMoneySymbol(5, "GBP")).toBe("£0.05");
  });

  it("unknown codes fall back to the ISO form, never a guessed symbol", () => {
    expect(formatMoneySymbol(100, "XYZ")).toBe("XYZ 1.00");
    expect(formatMoneySymbol(-100, "usd")).toBe("-usd 1.00");
  });

  it("formatMoney (aria/confirm/disclosure form) is unchanged", () => {
    expect(formatMoney(614, "USD")).toBe("USD 6.14");
    expect(formatMoney(-614, "EUR")).toBe("-EUR 6.14");
  });

  it("symbol pill text fits every coin at large amounts, all currencies", () => {
    for (const currency of ["USD", "EUR", "GBP", "INR"]) {
      for (const [size, maxFont] of [[220, 18], [144, 15], [128, 15], [112, 16]] as const) {
        const text = `+${formatMoneySymbol(12345678, currency)}`;
        const font = coinPillFontSize(text, size, maxFont, 20);
        expect(coinTextEmWidth(text) * font + 20, `${currency} ${text} @${size}`).toBeLessThanOrEqual(size * 0.92);
        expect(font).toBeGreaterThanOrEqual(10);
      }
    }
    // Shorter symbol strings earn full-size type back on the hero coin.
    expect(coinPillFontSize("+$42.50", 220, 18, 20)).toBe(18);
    expect(coinPillFontSize("+$42.50", 144, 15, 20)).toBe(15);
  });

  it("compact surfaces use symbols; aria/confirm/picker copy keeps ISO", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    // Coin pills + tight rows migrated.
    expect(read("components/SplitCoin.tsx")).toContain("formatMoneySymbol(netCents, currency)");
    expect(read("app/groups/[id]/page.tsx")).toContain("formatMoneySymbol(Math.abs(value), group.baseCurrency)");
    expect(read("components/InsightsExplorer.tsx")).toContain("formatMoneySymbol(totalCents, currency)");
    // Aria and confirm copy still built from the ISO formatter.
    expect(read("components/SplitCoin.tsx")).toContain("formatMoney(owedCents, currency)} owed to you");
    expect(read("app/friends/page.tsx")).toContain("owes you ${formatMoney(net, cur)}");
    expect(read("components/SettleRitual.tsx")).toContain("Amount ({currency})");
    expect(read("components/CurrencySelect.tsx")).not.toContain("formatMoneySymbol");
  });
});
