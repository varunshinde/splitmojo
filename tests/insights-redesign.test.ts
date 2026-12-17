import { describe, expect, it } from "vitest";
import {
  largestRemainderPercents,
  myShareEntries,
  parseInsightsSelection,
  summarizeInsightsRange,
  type InsightsSelection,
  type SpentWith,
} from "../lib/insights";
import { categoryColor, CATEGORY_COLORS } from "../lib/split-coin";

// #124: the redesign core must reconcile every section to one filtered
// entry set, keep legacy period links working, and keep category
// colors stable per name (never the direction colors).

const now = new Date(Date.UTC(2026, 11, 16, 12));
const exp = (
  id: string,
  date: string,
  category: string,
  myCents: number,
  opts: { paidBy?: string; group?: { id: string; name: string } | null; currency?: string; voided?: boolean; other?: string } = {},
) => {
  const other = opts.other ?? "priya";
  const paidBy = opts.paidBy ?? "me";
  return {
    id,
    description: id,
    category,
    currency: opts.currency ?? "USD",
    date: new Date(date + "T12:00:00Z"),
    voidedAt: opts.voided ? new Date() : null,
    group: opts.group ?? null,
    paidById: paidBy,
    paidBy: { id: paidBy, name: paidBy === "me" ? "Me" : paidBy },
    splits: [
      { userId: "me", amountOwedInCents: myCents, user: { id: "me", name: "Me" } },
      { userId: other, amountOwedInCents: myCents, user: { id: other, name: other } },
    ],
  };
};

const entries = myShareEntries(
  [
    exp("dec-dinner", "2026-12-15", "Dining out", 2500),
    exp("dec-groceries", "2026-12-10", "Groceries", 3000, { paidBy: "sam", other: "sam" }),
    exp("dec-group", "2026-12-12", "Travel", 4000, { group: { id: "goa", name: "Goa Trip" } }),
    exp("dec-eur", "2026-12-11", "Food & drink", 1000, { currency: "EUR", paidBy: "priya" }),
    exp("dec-voided", "2026-12-11", "Shopping", 99900, { voided: true }),
    exp("dec-future", "2026-12-25", "Gifts", 5000),
    exp("nov-dinner", "2026-11-15", "Dining out", 2000),
    exp("nov-rent", "2026-11-01", "Rent", 4000, { paidBy: "priya" }),
    exp("oct-travel", "2026-10-05", "Travel", 9000),
    exp("jun-old", "2026-06-05", "Travel", 7000),
  ],
  "me",
  "USD",
);

const selections: InsightsSelection[] = [
  { kind: "7d", month: null },
  { kind: "30d", month: null },
  { kind: "month", month: "2026-12" },
  { kind: "month", month: "2026-11" },
  { kind: "6m", month: null },
  { kind: "all", month: null },
];
const filters: SpentWith[] = [
  { type: "everyone" },
  { type: "person", id: "priya" },
  { type: "person", id: "sam" },
  { type: "group", id: "goa" },
];

describe("insights redesign core (#124)", () => {
  it("reconciles hero, categories, bars and who-covered under every lens", () => {
    for (const selection of selections) {
      for (const filter of filters) {
        const s = summarizeInsightsRange(entries, selection, filter, "me", now);
        const label = `${selection.kind}/${selection.month ?? ""}/${filter.type}`;
        expect(s.categories.reduce((a, c) => a + c.cents, 0), label).toBe(s.totalCents);
        expect(s.buckets.reduce((a, b) => a + b.cents, 0), label).toBe(s.totalCents);
        expect(s.whoCovered.reduce((a, c) => a + c.cents, 0), label).toBe(s.totalCents);
        expect(s.entries.reduce((a, e) => a + e.cents, 0), label).toBe(s.totalCents);
        if (s.previousTotalCents !== null) {
          expect(s.buckets.reduce((a, b) => a + b.previousCents, 0), label).toBe(s.previousTotalCents);
        }
      }
    }
  });

  it("excludes voided and future-dated expenses; converts per entry", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    // 2500 + 3000 + 4000 + EUR 1000->1250; voided and Dec 25 excluded.
    expect(s.totalCents).toBe(10750);
    expect(s.previousTotalCents).toBe(6000);
    expect(s.deltaCents).toBe(4750);
    expect(s.expenseCount).toBe(4);
    expect(s.dailyAverageCents).toBe(Math.round(10750 / 16));
  });

  it("marks new categories and computes change vs previous", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    const groceries = s.categories.find((c) => c.name === "Groceries");
    expect(groceries?.isNew).toBe(true);
    const dining = s.categories.find((c) => c.name === "Dining out");
    expect(dining?.changeCents).toBe(500);
    expect(dining?.isNew).toBe(false);
    // #146 dedupe: Travel is both top category and biggest jump, so
    // the jump card is suppressed instead of repeating the category.
    expect(s.biggestJump).toBeNull();
  });

  it("All has no previous period and no delta", () => {
    const s = summarizeInsightsRange(entries, { kind: "all", month: null }, { type: "everyone" }, "me", now);
    expect(s.previousTotalCents).toBeNull();
    expect(s.deltaCents).toBeNull();
    expect(s.biggestJump).toBeNull();
    expect(s.totalCents).toBe(10750 + 6000 + 9000 + 7000);
  });

  it("Spent-with narrows every figure, including the previous period", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "group", id: "goa" }, "me", now);
    expect(s.totalCents).toBe(4000);
    expect(s.previousTotalCents).toBe(0);
    const sam = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "person", id: "sam" }, "me", now);
    expect(sam.totalCents).toBe(3000);
    expect(sam.whoCovered[0]).toMatchObject({ name: "sam", cents: 3000 });
  });

  it("who-covered attributes my share to the payer and sums to the hero", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.whoCovered.find((c) => c.isMe)?.cents).toBe(6500);
    expect(s.frontedForOthersCents).toBe(6500);
  });

  it("heatmap biggest day matches the daily maximum", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.heatmap).toHaveLength(31);
    expect(s.biggestDay?.key).toBe("2026-12-12");
    expect(s.biggestDay?.cents).toBe(4000);
    expect(s.heatmap.reduce((a, d) => a + d.cents, 0)).toBe(s.totalCents);
  });

  it("legacy period params map onto the new lens; invalid falls back", () => {
    expect(parseInsightsSelection("this-month", undefined, now)).toEqual({ kind: "month", month: "2026-12" });
    expect(parseInsightsSelection("last-month", undefined, now)).toEqual({ kind: "month", month: "2026-11" });
    expect(parseInsightsSelection("6-months", undefined, now)).toEqual({ kind: "6m", month: null });
    expect(parseInsightsSelection("banana", undefined, now)).toEqual({ kind: "month", month: "2026-12" });
    expect(parseInsightsSelection("month", "2027-05", now)).toEqual({ kind: "month", month: "2026-12" });
    expect(parseInsightsSelection("month", "2026-13", now)).toEqual({ kind: "month", month: "2026-12" });
    expect(parseInsightsSelection(undefined, undefined, now)).toEqual({ kind: "month", month: "2026-12" });
  });

  it("leap February and Dec-Jan stepper boundaries", () => {
    const feb = summarizeInsightsRange(entries, { kind: "month", month: "2024-02" }, { type: "everyone" }, "me", now);
    expect(feb.heatmap).toHaveLength(29);
    expect(feb.range.previousLabel).toBe("Jan 2024");
    const jan = parseInsightsSelection("last-month", undefined, new Date(Date.UTC(2027, 0, 10)));
    expect(jan).toEqual({ kind: "month", month: "2026-12" });
  });
});

describe("honest comparisons + percents (#146/#149)", () => {
  it("partial current month compares vs same elapsed days previous month", () => {
    const withLateNov = myShareEntries(
      [
        exp("dec-a", "2026-12-10", "Dining out", 3000),
        exp("nov-early", "2026-11-10", "Dining out", 1000),
        exp("nov-late", "2026-11-20", "Dining out", 9000),
      ],
      "me",
      "USD",
    );
    const s = summarizeInsightsRange(withLateNov, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.range.previousLabel).toBe("Nov 1-16 so far");
    expect(s.previousTotalCents).toBe(1000); // Nov 20 is past the elapsed window
    expect(s.deltaCents).toBe(2000);
    expect(s.buckets.reduce((a, b) => a + b.previousCents, 0)).toBe(1000);
  });

  it("past month still compares against the full previous month", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-11" }, { type: "everyone" }, "me", now);
    expect(s.range.previousLabel).toBe("Oct 2026");
    expect(s.previousTotalCents).toBe(9000);
  });

  it("displayed percents sum to exactly 100 (largest remainder)", () => {
    expect(largestRemainderPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(largestRemainderPercents([333, 333, 334]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(largestRemainderPercents([0, 0])).toEqual([0, 0]);
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.categories.reduce((a, c) => a + c.percent, 0)).toBe(100);
  });

  it("future buckets and heatmap days are flagged; today is marked", () => {
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.buckets.some((b) => b.isFuture)).toBe(true);
    expect(s.buckets.filter((b) => b.isFuture).every((b) => b.cents === 0)).toBe(true);
    const future = s.heatmap.filter((d) => d.isFuture);
    expect(future.map((d) => d.key)).toContain("2026-12-25");
    expect(s.heatmap.find((d) => d.key === "2026-12-16")?.isToday).toBe(true);
    expect(future.every((d) => !d.isToday)).toBe(true);
  });
});

describe("category palette (#124)", () => {
  it("color follows the category name, never rank, never direction colors", () => {
    expect(categoryColor("Groceries")).toBe(categoryColor("Groceries"));
    expect(categoryColor("Groceries")).not.toBe(categoryColor("Travel"));
    for (const color of Object.values(CATEGORY_COLORS)) {
      expect(color.toUpperCase()).not.toBe("#1CC29F");
      expect(color.toUpperCase()).not.toBe("#FF652F");
    }
    expect(categoryColor("Other")).toBe("#9CA3AF");
    // Free-text categories are deterministic.
    expect(categoryColor("Boat stuff")).toBe(categoryColor("Boat stuff"));
  });
});

describe("converted-currency disclosure (#146 item 10)", () => {
  const dec = { kind: "month", month: "2026-12" } as const;
  it("names source currencies converted in the current window", () => {
    const s = summarizeInsightsRange(entries, dec, { type: "everyone" }, "me", now);
    expect(s.convertedFromCurrencies).toEqual(["EUR"]);
  });
  it("native-only lens reports no conversion (no disclosure noise)", () => {
    const s = summarizeInsightsRange(entries, dec, { type: "person", id: "sam" }, "me", now);
    expect(s.convertedFromCurrencies).toEqual([]);
  });
  it("conversion only in the previous window still counts (delta is converted)", () => {
    const prevOnly = myShareEntries(
      [exp("dec-usd", "2026-12-10", "Groceries", 1000), exp("nov-eur", "2026-11-10", "Groceries", 1000, { currency: "EUR" })],
      "me",
      "USD",
    );
    expect(summarizeInsightsRange(prevOnly, dec, { type: "everyone" }, "me", now).convertedFromCurrencies).toEqual(["EUR"]);
  });
  it("conversion outside both windows does not count", () => {
    const outside = myShareEntries(
      [exp("dec-usd", "2026-12-10", "Groceries", 1000), exp("jun-eur", "2026-06-10", "Groceries", 1000, { currency: "EUR" })],
      "me",
      "USD",
    );
    expect(summarizeInsightsRange(outside, dec, { type: "everyone" }, "me", now).convertedFromCurrencies).toEqual([]);
  });
});
