import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SUPPORTED_CURRENCIES, isSupportedCurrency } from "../lib/currency";
import { parseCurrency } from "../lib/validate";
import { localToday } from "../lib/local-date";
import { splitPreview } from "../lib/split-preview";

// Regression coverage for ux-audit issues #100-#104 (add-expense focus).

describe("#100 currency allowlist", () => {
  it("supports exactly the currencies with conversion rates", () => {
    // #185 expanded the allowlist to 50; every entry has a static rate.
    expect(SUPPORTED_CURRENCIES).toHaveLength(50);
    expect(SUPPORTED_CURRENCIES.slice(0, 4).map((c) => c.code)).toEqual(["USD", "EUR", "GBP", "INR"]);
    for (const c of SUPPORTED_CURRENCIES) expect(isSupportedCurrency(c.code)).toBe(true);
    expect(isSupportedCurrency("ZZZ")).toBe(false);
  });

  it("parseCurrency rejects fake and malformed codes, accepts supported ones", () => {
    expect(parseCurrency("usd")).toBe("USD");
    expect(parseCurrency(" EUR ")).toBe("EUR");
    expect(() => parseCurrency("ZZ")).toThrow(/currency/);
    expect(() => parseCurrency("ZZZ")).toThrow(/currency/);
    expect(parseCurrency("JPY")).toBe("JPY"); // supported since #185
  });

  it("no free-text currency inputs remain in expense/profile/group forms", () => {
    for (const file of [
      "components/AddExpenseForm.tsx",
      "components/EditExpenseForm.tsx",
      "components/GroupExpenseForm.tsx",
      "components/GroupInviteForms.tsx",
      "app/settings/page.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toContain("CurrencySelect");
      expect(src, file).not.toMatch(/maxLength=\{3\}/);
    }
  });
});

describe("#101 local date default", () => {
  it("localToday uses local calendar parts, not UTC", () => {
    // 2026-12-15 23:55 in America/Denver is 2026-12-16 in UTC; a Date
    // built from local parts must format back to the local day.
    const evening = new Date(2026, 11, 15, 23, 55);
    expect(localToday(evening)).toBe("2026-12-15");
    expect(localToday(new Date(2026, 0, 5, 0, 5))).toBe("2026-01-05");
  });

  it("add-expense form initializes from localToday, not toISOString", () => {
    const src = readFileSync("components/AddExpenseForm.tsx", "utf8");
    expect(src).toContain("localToday()");
    expect(src).not.toContain("toISOString().slice(0, 10)");
  });
});

describe("#102 picker targets and label", () => {
  it("trigger label is short and targets are 44px", () => {
    const src = readFileSync("components/ParticipantPicker.tsx", "utf8");
    expect(src).toContain('"Add people"');
    expect(src).toContain("min-h-11");
    expect(src).toMatch(/h-11 w-11/);
  });
});

describe("#103 amount copy states", () => {
  it("empty amount is a neutral hint, zero/negative explains itself", () => {
    const empty = splitPreview({ amountCents: null, mode: "equal", participantIds: ["a"], values: {} });
    expect(empty.error).toContain("Enter an amount");
    const zero = splitPreview({ amountCents: 0, mode: "equal", participantIds: ["a"], values: {} });
    expect(zero.error).toContain("more than zero");
    const negative = splitPreview({ amountCents: -500, mode: "equal", participantIds: ["a"], values: {} });
    expect(negative.error).toContain("more than zero");
  });

  it("split rows style the empty state neutrally and do not duplicate the amount", () => {
    const src = readFileSync("components/SplitControls.tsx", "utf8");
    expect(src).toContain("your share");
    expect(src).not.toContain("owes ${formatMoney(share, currency)}");
  });
});

describe("#104 coin preview density", () => {
  it("preview coin is smaller on mobile and scanned amounts never wrap", () => {
    const coin = readFileSync("components/SplitCoinPreview.tsx", "utf8");
    expect(coin).toMatch(/size=\{1[0-2][0-9]\}/);
    const items = readFileSync("components/ScannedItems.tsx", "utf8");
    expect(items).toContain("whitespace-nowrap");
  });
});
