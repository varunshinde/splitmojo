import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Regression coverage for ux-audit #238 (dashboard four-block
// alignment). Bounding-box measurements live in the verifier pass;
// these pin the structural decisions from the debate.
const dash = readFileSync("app/dashboard/page.tsx", "utf8");
const viz = readFileSync("components/BalanceViz.tsx", "utf8");
const coin = readFileSync("components/SplitCoin.tsx", "utf8");

describe("#238 one alignment system for the four blocks", () => {
  it("column gap 32, section gap 24, coin+actions attached at 12", () => {
    expect(dash).toContain("grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]");
    expect(dash.match(/min-w-0 space-y-6/g)).toHaveLength(2);
    expect(dash).toContain('<div className="space-y-3">');
    expect(dash).not.toContain("min-w-0 space-y-8");
  });
  it("Balances, Needs attention and Groups are headed cards like the coin", () => {
    for (const label of ["Needs attention", "Balances", "Your groups"]) {
      expect(dash).toContain(`aria-label="${label}" className="rounded-2xl border border-neutral-200/80 bg-white px-2 pb-2"`);
    }
    expect(dash.match(/min-h-\[52px\] items-center justify-between gap-3 border-b border-neutral-100 px-2/g)).toHaveLength(3);
    expect(dash.match(/text-lg font-semibold leading-7/g)).toHaveLength(3);
  });
  it("settled footnotes live inside their cards as footers", () => {
    expect(dash).toContain("Settled up with");
    expect(dash).toContain("Settled up in");
    // Balances settled footnote; Groups' is conditional-classed, and
    // the Needs attention overflow is a settle-chooser link footer
    // since #297, not a footnote.
    expect(dash.match(/border-t border-neutral-100 px-2 pb-1 pt-3/g)).toHaveLength(1);
    expect(dash).toContain('<Link href="/settle" className="flex min-h-11 items-center border-t border-neutral-100 px-2');
  });
  it("Groups rows use the same 76px module as Balances rows", () => {
    expect(dash).toContain("flex min-h-[76px] items-center gap-3 rounded-lg px-2 py-2");
  });
});

describe("#238 Balances row rhythm without hiding scope money", () => {
  it("dashboard opts into reserved direction + segment wrapping", () => {
    expect(dash).toContain("directionSegments={[lead, ...scopeSegments]}");
    expect(dash).toContain("reserveDirection");
    expect(dash).toContain("const scopeSegments = breakdown.rows");
  });
  it("reserve is opt-in: group-page BalanceRow defaults unchanged", () => {
    expect(viz).toContain("reserveDirection = false");
    expect(viz).toContain('reserveDirection && "min-h-10"');
    expect(viz).toContain('reserveDirection ? "items-start" : "items-center"');
    const group = readFileSync("app/groups/[id]/page.tsx", "utf8");
    expect(group).not.toContain("reserveDirection");
  });
  it("segments wrap between scopes and never clip a long segment", () => {
    expect(viz).toContain('<span className="whitespace-nowrap">{amount}</span>');
    expect(viz).not.toContain("line-clamp");
    expect(dash).not.toContain("truncate text-[13px] leading-5 text-neutral-500\">{direction}");
  });
});

describe("#238 symmetric coin legend", () => {
  it("two mirrored grid cells with a center divider, no wrap sentence", () => {
    expect(coin).toContain("grid w-full max-w-[19rem] grid-cols-2 divide-x divide-neutral-100");
    expect(coin).not.toContain("flex flex-wrap items-center justify-center gap-x-2");
    expect(coin).toContain("owed to you");
    expect(coin).toContain("you owe");
    expect(coin).toContain("Teal is owed to you, orange is what you owe.");
  });
});
