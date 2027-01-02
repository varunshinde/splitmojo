import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #107 (major, owner-reported): Activity amounts formed a
// ragged column — expense rows appended Edit/Receipt after the amount
// while settlement rows did not. Same class as friend ledger #97.
// ux-audit #87 (reopened): SettleRow name squeezed to one letter in
// the 22rem dashboard rail at desktop viewport; the PR #95 viewport
// breakpoint cannot see container width.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const activity = read("components/ActivityList.tsx");
const balanceViz = read("components/BalanceViz.tsx");
const settleRow = balanceViz.slice(balanceViz.indexOf("export function SettleRow"));

describe("activity amounts form one flush-right column (#107)", () => {
  it("amount leads the flush-right column; Edit/Receipt sit under it (#167)", () => {
    // #167 moved Edit/Receipt from their own line under the subtitle
    // into the right column under the amount. The #107 invariant is
    // unchanged: the amount is the first, flush-right element of that
    // column on every money row, never trailing after actions.
    const column = activity.indexOf("flex shrink-0 flex-col items-end");
    const amount = activity.indexOf("data-activity-amount");
    expect(column).toBeGreaterThan(-1);
    expect(amount).toBeGreaterThan(column);
    expect(activity.indexOf("<EditExpenseLink")).toBeGreaterThan(amount);
    expect(activity).not.toContain("-ml-2 mt-0.5 flex items-center gap-1");
    expect(activity).not.toContain("min-h-11 shrink-0 items-center px-1");
  });
  it("every money row carries the measured amount hook, tabular and unbreakable", () => {
    // One column component serves every kind of row; #279 adds the label
    // hook (data-activity-amount-label).
    expect(activity.match(/data-activity-amount(?![-\w])/g)).toHaveLength(1);
    expect(activity.match(/data-activity-amount-label/g)).toHaveLength(1);
    expect(activity).toContain("whitespace-nowrap text-base font-semibold tabular-nums");
  });
  it("deleted expenses leave the feed; deletion is recorded (#352)", () => {
    expect(activity).toContain("expense deleted — doesn't count");
    expect(activity).not.toContain("item.expense.voidedAt");
  });
  it("totals keep ink/neutral tones, no signed-effect recoloring", () => {
    expect(activity).not.toContain("text-owe");
    expect(activity).toContain('item.type === "settlement" ? "text-neutral-600"');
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
