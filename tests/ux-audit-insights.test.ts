import { describe, expect, it } from "vitest";
import { categoryCoinParts, trendMonthSelected, type RankedAmount } from "../lib/insights";

// Regression tests for the Dec 16, 2026 insights ux-audit batch
// (#110-#114). Page-level behavior is covered in e2e/smoke.spec.ts;
// the pure ordering/selection/color rules live here.

describe("trendMonthSelected (#111)", () => {
  it("selects the last coin for this month and the second-to-last for last month", () => {
    expect([0, 1, 2, 3, 4, 5].filter((i) => trendMonthSelected("this-month", i, 6))).toEqual([5]);
    expect([0, 1, 2, 3, 4, 5].filter((i) => trendMonthSelected("last-month", i, 6))).toEqual([4]);
  });

  it("crowns no single month for the 6-months period", () => {
    expect([0, 1, 2, 3, 4, 5].filter((i) => trendMonthSelected("6-months", i, 6))).toEqual([]);
  });
});

describe("categoryCoinParts (#112)", () => {
  const ranked = (rows: [string, number][]): RankedAmount[] =>
    rows.map(([name, cents]) => ({ name, cents, percent: 0 }));

  it("sorts Other into rank order and labels its category count", () => {
    // Tester seed: Other (48233) outranked Entertainment (32625) but
    // was pinned below it: 32% / 26% / 17% / 25%.
    const parts = categoryCoinParts(
      ranked([
        ["Transport", 62500],
        ["Travel", 49210],
        ["Entertainment", 32625],
        ["Groceries", 12000],
        ["Utilities", 10000],
        ["Health", 8000],
        ["Home", 7000],
        ["Pets", 6000],
        ["Gifts", 5233],
        ["Fees", 3000],
        ["Fun", 2000],
      ]),
    );
    expect(parts.map((part) => [part.label, part.cents])).toEqual([
      ["Transport", 62500],
      ["Travel", 49210],
      ["Other (8 categories)", 48233],
      ["Entertainment", 32625],
    ]);
    expect(parts[2].isOther).toBe(true);
    expect(parts[2].otherCount).toBe(8);
  });

  it("passes four or fewer categories through in rank order, no Other", () => {
    const parts = categoryCoinParts(ranked([["Rent", 18000], ["Utilities", 12000]]));
    expect(parts.map((part) => part.label)).toEqual(["Rent", "Utilities"]);
    expect(parts.every((part) => !part.isOther)).toBe(true);
  });

  it("puts a named category before Other on an exact tie", () => {
    const parts = categoryCoinParts(
      ranked([["A", 500], ["B", 400], ["C", 300], ["D", 150], ["E", 150]]),
    );
    expect(parts.map((part) => part.label)).toEqual(["A", "B", "C", "Other (2 categories)"]);
  });
});

import { neutralCategoryColor, NEUTRAL_CATEGORY_COLORS, OTHER_CATEGORY_COLOR } from "../lib/split-coin";

describe("neutralCategoryColor (#114)", () => {
  it("never uses the teal/orange direction colors or the settled gray", () => {
    const fills = [0, 1, 2, 3].map((rank) => neutralCategoryColor(rank, false));
    fills.push(neutralCategoryColor(0, true));
    for (const fill of fills) {
      expect(["#1CC29F", "#FF652F", "#D4D4D4"]).not.toContain(fill);
    }
  });

  it("gives named ranks distinct shades and Other its own gray", () => {
    expect(new Set(NEUTRAL_CATEGORY_COLORS).size).toBe(NEUTRAL_CATEGORY_COLORS.length);
    expect(neutralCategoryColor(0, true)).toBe(OTHER_CATEGORY_COLOR);
    expect(NEUTRAL_CATEGORY_COLORS).not.toContain(OTHER_CATEGORY_COLOR);
  });
});
