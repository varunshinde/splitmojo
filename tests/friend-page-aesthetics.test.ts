import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #97 (owner-reported): friend page type was oversized vs the
// dashboard/group rhythm and ledger amounts never formed a column —
// expense rows appended Edit/Receipt after the effect column while
// settlement rows did not, shifting the money column by row type.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const friend = read("app/friends/[id]/page.tsx");

describe("friend page type rhythm matches group/dashboard (#97)", () => {
  it("hero sentence is text-2xl at all widths, never text-3xl/4xl", () => {
    expect(friend).not.toContain("text-3xl");
    expect(friend).not.toContain("sm:text-4xl");
    expect(friend.match(/text-2xl font-semibold leading-snug tracking-tight/g)).toHaveLength(2);
  });
  it("pair coin is 144px, not the oversized 190px", () => {
    expect(friend).toContain("size={144}");
    expect(friend).not.toContain("size={190}");
  });
  it("ledger titles are 15px on phone, base on desktop, snug leading", () => {
    expect(friend).toContain("text-[15px] font-medium leading-snug md:text-base");
  });
});

describe("ledger amounts form one flush-right column (#97)", () => {
  it("effect column is fixed width at both viewports", () => {
    expect(friend).toContain('className="w-32 shrink-0 text-right md:w-40"');
    expect(friend).not.toContain("w-32 shrink-0 text-right md:w-auto");
  });
  it("Edit/Receipt live in the action row under the subtitle, not after amounts", () => {
    const actionRow = friend.indexOf("-ml-2 mt-0.5 flex items-center gap-1");
    const effectCall = friend.indexOf("{effectColumn(h.deltaCents, h.balanceAfterCents)}");
    expect(actionRow).toBeGreaterThan(-1);
    expect(effectCall).toBeGreaterThan(actionRow);
    // The old trailing placement is gone.
    expect(friend).not.toContain("min-h-11 shrink-0 items-center px-1");
  });
  it("running balance and direction stay visible, amounts unbreakable", () => {
    expect(friend).toContain("balance{\" \"}");
    expect(friend).toContain("owes you");
    expect(friend).toContain("whitespace-nowrap text-[15px] font-semibold leading-5 tabular-nums");
  });
  it("subtitle amounts never split currency from number (verifier repair)", () => {
    expect(friend).toContain('paid <span className="whitespace-nowrap">{formatMoney(h.expense.amountInCents, h.expense.currency)}</span>');
    expect(friend).toContain('className="whitespace-nowrap font-semibold tabular-nums text-neutral-700"');
    expect(friend).toContain('className={`whitespace-nowrap tabular-nums ${net > 0 ? "text-brand" : "text-owe"}`}');
  });
  it("settle prominence and legend scale are unchanged", () => {
    expect(friend).toContain('buttonClass("primary", "min-h-12 px-6 text-base md:min-h-12")');
    expect(friend).toContain("flex-col items-start gap-x-3 gap-y-1 text-left text-sm");
  });
});
