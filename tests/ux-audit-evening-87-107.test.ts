import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #107 (major, owner-reported): Activity amounts formed a
// ragged column — expense rows appended Edit/Receipt after the amount
// while settlement rows did not. Same class as friend ledger #97.
// ux-audit #87 (reopened): SettleRow name squeezed to one letter in
// the 22rem dashboard rail at desktop viewport; the PR #95 viewport
// breakpoint cannot see container width.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const activity = read("app/activity/page.tsx");
const balanceViz = read("components/BalanceViz.tsx");
const settleRow = balanceViz.slice(balanceViz.indexOf("export function SettleRow"));

describe("activity amounts form one flush-right column (#107)", () => {
  it("amount is the last element on expense rows; Edit/Receipt sit under the subtitle", () => {
    const actionRow = activity.indexOf("-ml-2 mt-0.5 flex items-center gap-1");
    const amount = activity.indexOf("data-activity-amount");
    expect(actionRow).toBeGreaterThan(-1);
    expect(amount).toBeGreaterThan(actionRow);
    // The old trailing placement after the amount is gone.
    expect(activity).not.toContain("min-h-11 shrink-0 items-center px-1");
    expect(activity.indexOf("<EditExpenseLink")).toBeLessThan(amount);
  });
  it("every money row carries the measured amount hook, tabular and unbreakable", () => {
    expect(activity.match(/data-activity-amount/g)).toHaveLength(2);
    expect(activity).toContain("shrink-0 whitespace-nowrap text-base font-semibold tabular-nums");
  });
  it("voided expenses are labeled and struck through, never silently normal", () => {
    expect(activity).toContain("voided — doesn't count");
    expect(activity).toContain("text-neutral-400 line-through");
  });
  it("totals keep ink/neutral tones, no signed-effect recoloring", () => {
    expect(activity).not.toContain("text-owe");
    expect(activity).toContain("tabular-nums text-neutral-600");
  });
});

describe("settle row is container-aware, names never squeeze to a letter (#87)", () => {
  it("row is its own container with a 30rem wide-mode threshold", () => {
    expect(settleRow).toContain("@container");
    expect(settleRow).toContain("@min-[30rem]:inline-flex");
    expect(settleRow).toContain("@min-[30rem]:truncate");
  });
  it("viewport breakpoints no longer decide avatar/name/amount layout", () => {
    expect(settleRow).not.toContain("hidden sm:inline-flex");
    expect(settleRow).not.toContain("sm:truncate");
    expect(settleRow).not.toContain("sm:hidden");
    expect(settleRow).not.toContain("sm:block");
  });
  it("narrow base wraps names and stacks the amount; name is measurable", () => {
    expect(settleRow).toContain("break-words");
    expect(settleRow).toContain("data-settle-name");
    expect(settleRow).toContain("@min-[30rem]:hidden");
  });
});
