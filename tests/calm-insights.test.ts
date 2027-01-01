import { describe, expect, it } from "vitest";
import { myShareEntries, summarizeInsights } from "../lib/insights";
import { splitPreview } from "../lib/split-preview";

describe("splitPreview", () => {
  it("previews equal shares with remainder cents", () => {
    const preview = splitPreview({
      amountCents: 1000,
      mode: "equal",
      participantIds: ["a", "b", "c"],
      values: {},
    });
    expect(preview.error).toBeNull();
    expect(preview.shares.map((share) => share.amountOwedInCents)).toEqual([334, 333, 333]);
  });

  it("validates exact totals and reports the remaining amount", () => {
    const preview = splitPreview({
      amountCents: 1000,
      mode: "exact",
      participantIds: ["a", "b"],
      values: { a: "4.00", b: "5.00" },
    });
    expect(preview.error).toContain("1.00 still needs to be assigned");
    expect(preview.shares.map((share) => share.amountOwedInCents)).toEqual([400, 500]);
  });

  it("validates percentages and share weights", () => {
    expect(
      splitPreview({ amountCents: 1000, mode: "percentage", participantIds: ["a", "b"], values: { a: "40", b: "50" } }).error,
    ).toContain("90%");
    expect(
      splitPreview({ amountCents: 900, mode: "shares", participantIds: ["a", "b"], values: { a: "2", b: "1" } }).shares.map(
        (share) => share.amountOwedInCents,
      ),
    ).toEqual([600, 300]);
    // #360: an explicit 0 weight is allowed; all-zero is impossible.
    expect(
      splitPreview({ amountCents: 900, mode: "shares", participantIds: ["a", "b"], values: { a: "1", b: "0" } }).shares.map(
        (share) => share.amountOwedInCents,
      ),
    ).toEqual([900, 0]);
    expect(
      splitPreview({ amountCents: 900, mode: "shares", participantIds: ["a"], values: { a: "0" } }).error,
    ).toContain("more than zero");
  });

  it("requires participants and an amount", () => {
    expect(splitPreview({ amountCents: 100, mode: "equal", participantIds: [], values: {} }).error).toContain("at least one");
    expect(splitPreview({ amountCents: null, mode: "equal", participantIds: ["a"], values: {} }).error).toContain("Enter an amount");
  });
});

describe("insights summary", () => {
  const now = new Date(Date.UTC(2026, 11, 12));
  const expense = (
    id: string,
    month: number,
    category: string,
    cents: number,
    voidedAt: Date | null = null,
  ) => ({
    id,
    description: id,
    category,
    currency: "USD",
    date: new Date(Date.UTC(2026, month, 10)),
    voidedAt,
    group: null,
    splits: [
      { userId: "me", amountOwedInCents: cents },
      { userId: "other", amountOwedInCents: cents },
    ],
  });

  it("uses only my non-voided share and ranks categories", () => {
    const entries = myShareEntries(
      [
        expense("dinner", 11, "Dining out", 12000),
        expense("groceries", 11, "Groceries", 8000),
        expense("voided", 11, "Dining out", 99900, new Date()),
        expense("last-month", 10, "Dining out", 5000),
      ],
      "me",
      "USD",
    );
    const summary = summarizeInsights(entries, "this-month", now);
    expect(summary.totalCents).toBe(20000);
    expect(summary.previousTotalCents).toBe(5000);
    expect(summary.deltaCents).toBe(15000);
    expect(summary.categories.map((category) => [category.name, category.cents, category.percent])).toEqual([
      ["Dining out", 12000, 60],
      ["Groceries", 8000, 40],
    ]);
    expect(summary.topExpenses.map((item) => item.id)).toEqual(["dinner", "groceries"]);
    expect(summary.thisMonthTopCategory?.name).toBe("Dining out");
  });

  it("builds a zero-filled six-month trend and previous-period delta", () => {
    const entries = myShareEntries(
      [
        expense("jun", 5, "Travel", 6000),
        expense("dec", 11, "Travel", 12000),
        expense("previous", 4, "Travel", 3000),
      ],
      "me",
      "USD",
    );
    const summary = summarizeInsights(entries, "6-months", now);
    expect(summary.monthlyTrend.map((month) => month.shortLabel)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(summary.monthlyTrend.map((month) => month.cents)).toEqual([0, 0, 0, 0, 0, 12000]);
    expect(summary.totalCents).toBe(12000);
    expect(summary.previousTotalCents).toBe(9000);
  });
});
