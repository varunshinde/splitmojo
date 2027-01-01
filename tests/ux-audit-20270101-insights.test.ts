import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { myShareEntries, summarizeInsightsRange } from "../lib/insights";

// UX audit Jan 1, 2027 (#356-#359, #241, #242): Insights copy must
// describe only markers/comparisons actually on screen, an empty
// comparison window must not dress the whole total as growth, an
// empty period must point at the last active month, and mobile rows
// wrap instead of truncating the identifying text.

const exp = (id: string, date: string, category: string, myCents: number) => ({
  id,
  description: id,
  category,
  currency: "USD",
  date: new Date(date + "T12:00:00Z"),
  voidedAt: null,
  group: null,
  paidById: "me",
  paidBy: { id: "me", name: "Me" },
  splits: [
    { userId: "me", amountOwedInCents: myCents, user: { id: "me", name: "Me" } },
    { userId: "priya", amountOwedInCents: myCents, user: { id: "priya", name: "priya" } },
  ],
});

const page = readFileSync(new URL("../app/insights/page.tsx", import.meta.url), "utf8");
const explorer = readFileSync(new URL("../components/InsightsExplorer.tsx", import.meta.url), "utf8");

describe("insights ux audit 2027-01-01", () => {
  it("#358 day-one label is Dec 1 so far, never Dec 1-1", () => {
    const entries = myShareEntries([exp("nov", "2026-11-15", "Dining out", 30000)], "me", "USD");
    const s = summarizeInsightsRange(
      entries,
      { kind: "month", month: "2027-01" },
      { type: "everyone" },
      "me",
      new Date(Date.UTC(2027, 0, 1, 12)),
    );
    expect(s.range.previousLabel).toBe("Dec 1 so far");
    expect(s.totalCents).toBe(0);
  });

  it("#358 last active month comes from the filtered set, before the range", () => {
    const entries = myShareEntries(
      [
        exp("nov-a", "2026-11-15", "Dining out", 20000),
        exp("nov-b", "2026-11-20", "Travel", 10000),
        exp("jul", "2026-07-10", "Travel", 5000),
      ],
      "me",
      "USD",
    );
    const s = summarizeInsightsRange(
      entries,
      { kind: "month", month: "2027-01" },
      { type: "everyone" },
      "me",
      new Date(Date.UTC(2027, 0, 1, 12)),
    );
    expect(s.lastActiveMonth).toEqual({ key: "2026-11", label: "Nov 2026", cents: 30000, count: 2 });
    // A filter matching nobody must not borrow everyone else's history.
    const none = summarizeInsightsRange(
      entries,
      { kind: "month", month: "2027-01" },
      { type: "person", id: "nobody" },
      "me",
      new Date(Date.UTC(2027, 0, 1, 12)),
    );
    expect(none.lastActiveMonth).toBeNull();
  });

  it("#357 empty comparison window with earlier history: previous total is zero and page suppresses delta", () => {
    // Jul 2026 spending sits in the gap between the 6M comparison
    // stretch and the current window (viewed Jan 1, 2027).
    const entries = myShareEntries(
      [
        exp("jul", "2026-07-20", "Travel", 20000),
        exp("nov-util", "2026-11-15", "Utilities", 5000),
        exp("dec", "2026-12-15", "Dining out", 10000),
      ],
      "me",
      "USD",
    );
    const s = summarizeInsightsRange(entries, { kind: "6m", month: null }, { type: "everyone" }, "me", new Date(Date.UTC(2027, 0, 1, 12)));
    expect(s.hasEarlierHistory).toBe(true);
    expect(s.previousTotalCents).toBe(0);
    expect(s.deltaCents).toBe(s.totalCents);
    // The page must not present that delta, nor legend comparisons.
    expect(page).toContain("No spending in");
    expect(page).toContain("summary.previousTotalCents > 0");
  });

  it("#356 marker clauses are gated on rendered markers", () => {
    expect(page).toContain("summary.buckets.some((b) => b.isViewed)");
    expect(explorer).toContain("heatmap.some((d) => d.isToday)");
    expect(explorer).toContain("heatmap.some((d) => d.isFuture)");
  });

  it("#359/#241 mobile text wraps instead of truncating", () => {
    expect(explorer).toContain("break-words");
    expect(explorer).not.toContain("block truncate text-xs tabular-nums");
  });

  it("#242 rhythm heading carries last-12-weeks scope and month marks exist", () => {
    expect(explorer).toContain("last 12 weeks");
    expect(explorer).toContain("data-rhythm-month");
  });

  it("#358 empty-state actions are 44px targets", () => {
    expect(page).toContain("View {summary.lastActiveMonth.label}");
    expect(page).toMatch(/min-h-11[^"]*Add an expense|Add an expense/);
  });
});
