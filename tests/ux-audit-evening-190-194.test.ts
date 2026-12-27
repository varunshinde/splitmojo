import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Regression coverage for ux-audit #190-#194 (evening reviewer-fixer,
// dashboard batch). Layout measurements live in the verifier pass;
// these pin the structural decisions from the debate.
const dash = readFileSync("app/dashboard/page.tsx", "utf8");
const ui = readFileSync("components/ui/ui.tsx", "utf8");
const viz = readFileSync("components/BalanceViz.tsx", "utf8");

describe("#190 invite cards compact, actions never split", () => {
  it("invite cards sit in a tight stack, text on its own row", () => {
    expect(dash).toContain("· group invitation");
    expect(dash).toContain("· friend request");
    expect(dash).not.toContain("basis-48");
    expect(dash).not.toContain("basis-56");
  });
  it("Accept/Decline share one action row per card, wrapping whole at 320px (#298)", () => {
    expect(dash.match(/mt-2 flex flex-wrap items-center gap-2/g)).toHaveLength(2);
  });
  it("every invitation/settle action names its target (#298)", () => {
    expect(dash).toContain("Accept group invitation to ${group.name}");
    expect(dash).toContain("Decline friend request from ${requester.name}");
    expect(dash).toContain("Settle up with ${u.name}");
    expect(dash).not.toContain('className="ml-auto"');
  });
  it("requester email stays fully visible, not truncated", () => {
    expect(dash).toContain("break-all text-[13px] text-neutral-500");
  });
});

describe("#191 Needs attention discloses its cap", () => {
  it("counts nonzero scopes and says Showing X of Y when capped", () => {
    expect(dash).toContain("queueRows.filter((row) => row.netCents !== 0).length");
    expect(dash).toContain("Showing {queue.length} of {queueTotal} — see all {queueTotal} balances to settle");
    expect(dash).not.toContain("Balances below");
  });
  it("queue rows key by scope href, not person alone", () => {
    expect(dash).toContain("key={href}");
  });
});

describe("#192 balances subline shortened, amounts kept", () => {
  it("dashboard scope labels drop Outside groups/In prefixes only", () => {
    expect(dash).toContain('row.label === "Outside groups" ? "Outside"');
    expect(dash).toContain('row.label.startsWith("In ") ? row.label.slice(3)');
    expect(dash).toContain("formatMoneySymbol(Math.abs(row.netCents), cur)");
  });
});

describe("#193 truly-empty dashboard leads with Start", () => {
  it("truly empty requires no friends and no pending outgoing", () => {
    expect(dash).toContain("friends.length === 0 && friendReq.outgoing.length === 0");
  });
  it("doors hide only for truly empty; groups section suppressed there", () => {
    expect(dash).toContain("{isTrulyEmpty ? (");
    expect(dash).toContain("{!isTrulyEmpty && (");
    expect(dash).toContain("isNewUser && !isTrulyEmpty");
  });
  it("View all only with groups; duplicate Create a group dropped with Start card", () => {
    expect(dash).toContain("{groups.length > 0 && (");
    expect(dash).toContain("{!isNewUser && <>");
  });
});

describe("#194 one focus-visible style", () => {
  const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
  it("buttons/button-links carry it via buttonClass", () => {
    expect(ui).toContain(focus);
  });
  it("chrome (layout/nav/search) carries the same style", () => {
    for (const f of ["app/layout.tsx", "components/NavLinks.tsx", "components/GlobalSearch.tsx", "components/MobileTabBar.tsx"]) {
      expect(readFileSync(f, "utf8")).toContain(focus);
    }
  });
  it("balance rows and dashboard links carry the same style", () => {
    expect(viz).toContain(focus);
    expect(dash.match(new RegExp(focus.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"), "g"))!.length).toBeGreaterThanOrEqual(4);
  });
});
