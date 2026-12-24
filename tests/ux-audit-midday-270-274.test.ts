import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Regression coverage for ux-audit #270-#274 (midday reviewer-fixer,
// settle focus). Layout assertions pin the exact class contracts the
// tester measured broken; flow assertions pin the copy/branching.

const ritual = readFileSync("components/SettleRitual.tsx", "utf8");
const settlePage = readFileSync("app/settle/page.tsx", "utf8");

describe("#270 payment handoff rows stack on mobile", () => {
  it("both provider and Zelle rows stack label above handle, side-by-side on md", () => {
    const stacked = ritual.match(/flex min-h-11 flex-col items-start[^"]*md:flex-row/g) ?? [];
    expect(stacked.length).toBe(2);
  });
  it("handles can shrink and wrap at every width, never truncated", () => {
    expect(ritual).not.toContain("shrink-0 break-all");
    expect(ritual.match(/min-w-0 max-w-full break-all/g)?.length).toBe(2);
    expect(ritual).not.toMatch(/displayHandle[^<]*truncate/);
  });
  it("amounts never break mid-number in handoff labels", () => {
    expect(ritual).toContain(
      'Pay <span className="whitespace-nowrap tabular-nums">{formatMoneySymbol(check.cents, currency)}</span> with {option.label}',
    );
    expect(ritual).toContain('"Copy Zelle details to pay "');
  });
});

describe("#274 stale group settle link reframes to the person", () => {
  it("heading names the person when origin group is settled and another scope is nonzero", () => {
    expect(settlePage).toContain(
      "originGroup && !(originRow && originRow.netCents === 0 && nonzeroRows.length > 0)",
    );
    expect(settlePage).toContain("recording it will not change {originGroup.name}");
    expect(settlePage).toContain("bg-amber-50 px-3 py-2 text-sm text-amber-900");
  });
  it("back link still truthfully names the origin group", () => {
    expect(settlePage).toContain("`Back to ${originGroup.name}`");
  });
});

describe("#272 unavailable settle person link explains itself", () => {
  it("generic notice above the chooser when a person param did not resolve", () => {
    expect(settlePage).toContain("{sp.person && (");
    expect(settlePage).toContain(
      "That settle link isn&rsquo;t available. Pick a balance below instead; nothing was recorded.",
    );
  });
});

describe("#273 settle tap targets are at least 44px", () => {
  it("pending view-payment and Open Friends links carry min-h-11", () => {
    expect(settlePage).toContain('className="inline-flex min-h-11 items-center px-1 font-semibold underline"');
    expect(settlePage).toContain("view payment");
    expect(settlePage).toContain(
      'className="inline-flex min-h-11 items-center px-2 font-semibold text-brand hover:underline">Open Friends',
    );
  });
});

describe("#271 chooser column capped near ritual width", () => {
  it("whole chooser is max-w-2xl, not the stretched 60rem", () => {
    expect(settlePage).toContain('className="mx-auto max-w-2xl space-y-6"');
    expect(settlePage).not.toContain("max-w-[60rem]");
  });
});
