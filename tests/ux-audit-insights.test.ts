import { describe, expect, it } from "vitest";
import { trendMonthSelected } from "../lib/insights";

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
