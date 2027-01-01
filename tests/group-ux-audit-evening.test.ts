import { describe, it, expect } from "vitest";
import fs from "fs";

// ux-audit #80-#84, #87 (evening run): blind-action confirms, unbreakable
// amounts, no mobile truncation/stray avatar initial, pending disclosure.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const group = read("app/groups/[id]/page.tsx");
const viz = read("components/BalanceViz.tsx");

describe("group page blind actions ask first (#80, #81)", () => {
  it("Delete confirms with name, amount and receipt loss (#352)", () => {
    expect(group).toContain("DeleteExpenseButton");
    const btn = read("components/DeleteExpenseButton.tsx");
    expect(btn).toContain('Delete "${description}"');
    expect(btn).toContain("receipt photos are removed for good");
  });
  it("Leave confirms with the current balance and no blocking", () => {
    expect(group).toContain("Leave ${group.name}?");
    expect(group).toContain("leaving does not erase that");
    expect(group).toContain("rejoining needs a new invitation");
  });
});

describe("amounts and names stay readable (#82, #83, #87)", () => {
  it("everyone's coin columns size to content, amounts unbreakable", () => {
    expect(group).toContain("flex min-w-16 flex-col");
    expect(group).not.toContain("flex w-16 flex-col");
    expect(group).toContain("whitespace-nowrap text-xs font-bold tabular-nums");
  });
  it("doors do not embed the group name visibly, aria keeps it", () => {
    expect(group).toContain('scanLabel="Scan a receipt"');
    expect(group).toContain('addLabel="Add expense"');
    expect(group).toContain("scanAriaLabel={`Scan a receipt into ${group.name}`}");
  });
  it("settle rows: no mobile avatar pair, names wrap on mobile", () => {
    expect(viz).not.toContain('size="sm"');
    // #87 reopened: container width, not viewport, decides truncation.
    expect(viz).toContain("break-words text-base font-medium leading-5 text-ink @min-[30rem]:truncate");
  });
});

describe("pending payments are disclosed, not netted (#84)", () => {
  it("pending line sits with the settle plan, dates unbreakable, You naming", () => {
    expect(group).toContain("counted in these balances or this plan yet");
    expect(group).toContain("confirm or reject");
    expect(group).toContain('<span className="whitespace-nowrap"><LocalDate iso={s.createdAt');
    expect(group).toContain('s.fromUserId === me.id ? "You" : s.fromUser.name} paid');
  });
});
