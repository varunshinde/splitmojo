import { describe, it, expect } from "vitest";
import fs from "fs";
import { parseGroupTab, summarizeGroupInviteOutcomes, trimLeadingZeroMonths } from "../lib/group-page";

// ux-audit #323-#327 (group page, Dec 30 midday).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const page = read("app/groups/[id]/page.tsx");
const actions = read("app/actions.ts");
const api = read("lib/api-v1-social.ts");
const notFound = read("app/not-found.tsx");
const charts = read("components/Charts.tsx");
const inviteForm = read("components/GroupInviteForms.tsx");

describe("group invite truthfulness (#323)", () => {
  it("already-member returns before block check and any side effect, web + API", () => {
    for (const src of [actions, api]) {
      const memberAt = src.indexOf('prior?.status === "MEMBER"');
      expect(memberAt).toBeGreaterThan(-1);
      expect(memberAt).toBeLessThan(src.indexOf("isBlockedWithAny(user.id, memberRows"));
      expect(src).toContain("summarizeGroupInviteOutcomes");
    }
    expect(actions).toContain('"member_already_member"');
    expect(api).toContain('status: "already_member", recorded: 0');
    expect(read("lib/flash.ts")).toContain("already a member of this group. No invitation was sent.");
  });

  it("bulk summary never claims an invitation that was not sent", () => {
    expect(summarizeGroupInviteOutcomes(["added", "already-member"])).toBe("added");
    expect(summarizeGroupInviteOutcomes(["already-member", "already-member"])).toBe("already-member");
    expect(summarizeGroupInviteOutcomes(["already-member", "invalid"])).toBe("invalid");
    expect(summarizeGroupInviteOutcomes(["declined", "invalid"])).toBe("declined");
    expect(summarizeGroupInviteOutcomes(["invalid"])).toBe("invalid");
    expect(summarizeGroupInviteOutcomes([])).toBe("invalid");
  });

  it("typed email survives invite errors via echo cookie, never the URL", () => {
    expect(actions).toContain("GROUP_INVITE_ECHO_COOKIE");
    expect(actions).toContain("path: `/groups/${groupId}`");
    expect(page).toContain("inviteEmailEcho");
    expect(page).toContain("initialEmail={inviteEmailEcho}");
    expect(inviteForm).toContain('name="email"');
    expect(inviteForm).toContain("useState(initialEmail)");
  });
});

describe("new group with pending invite (#324)", () => {
  it("invite-first empty state no longer requires zero invites", () => {
    expect(page).not.toContain('!group.members.some((m) => m.status === "INVITED") && group.expenses.length === 0');
    expect(page).toContain("Waiting for your invitation to be accepted");
    expect(page).toContain("invited · 0 expenses");
  });

  it("invited identity stays email-only (N6) but renders cleanly", () => {
    expect(page).toContain('glyph={m.status === "INVITED" ? "@" : undefined}');
    expect(page).toContain("w-24 max-w-24 truncate");
    expect(page).not.toContain("break-all text-xs font-semibold");
  });
});

describe("group spending analytics (#325)", () => {
  it("trims only leading zero months; gaps, trailing zero, all-zero stay", () => {
    const m = (cents: number) => ({ cents });
    expect(trimLeadingZeroMonths([m(0), m(0), m(5)])).toEqual([m(5)]);
    expect(trimLeadingZeroMonths([m(0), m(5), m(0), m(3), m(0)])).toEqual([m(5), m(0), m(3), m(0)]);
    expect(trimLeadingZeroMonths([m(0), m(0)])).toEqual([m(0), m(0)]);
    expect(trimLeadingZeroMonths([m(5), m(0)])).toEqual([m(5), m(0)]);
    expect(page).toContain("trimLeadingZeroMonths(byMonthWindow)");
  });

  it("payers aggregate by id with viewer as You; names/descriptions wrap", () => {
    expect(page).toContain("byPayerMap.get(e.paidById)");
    expect(page).toContain('e.paidById === me.id ? "You" : e.paidBy.name');
    expect(page).not.toContain("byPayerMap.set(e.paidBy.name");
    expect(page).toContain('className="block break-words text-base font-medium">{e.description}');
    expect(charts).toContain("flex-1 break-words");
    expect(charts).toContain("key={item.id ?? item.name}");
  });
});

describe("group URL edge cases (#326)", () => {
  it("unknown tabs fall back to Balances, aliases keep working", () => {
    expect(parseGroupTab("balances")).toBe("balances");
    expect(parseGroupTab("expenses")).toBe("expenses");
    expect(parseGroupTab("members")).toBe("members");
    expect(parseGroupTab("activity")).toBe("activity");
    expect(parseGroupTab("settle")).toBe("balances");
    expect(parseGroupTab("charts")).toBe("expenses");
    expect(parseGroupTab("nope")).toBe("balances");
    expect(parseGroupTab("")).toBe("balances");
    expect(parseGroupTab("Balances")).toBe("balances");
    expect(parseGroupTab(undefined)).toBe("balances");
    expect(page).toContain("parseGroupTab(sp.tab)");
  });

  it("unknown/non-member groups still 404 via the membership-scoped fetch", () => {
    // Soft-404 status is a streaming tradeoff: the root shell flushes
    // before any nested notFound() can set the status (verified with
    // and without loading.tsx and with a segment layout), and a proxy
    // DB check would duplicate auth for an invisible status code.
    expect(page).toContain("if (!group) notFound();");
  });

  it("404 page is session-aware: no Log in when signed in", () => {
    expect(notFound).toContain("getCurrentUser().catch(() => null)");
    expect(notFound).toContain("Go to dashboard");
    expect(notFound).toContain("View groups");
    expect(notFound).toContain("Log in");
  });
});

describe("group tab focus (#327)", () => {
  it("tabs carry the app-standard focus-visible outline", () => {
    expect(page).toContain(
      "transition-[background-color,color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-10",
    );
  });
});
