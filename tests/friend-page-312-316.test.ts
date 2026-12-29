import { describe, it, expect } from "vitest";
import fs from "fs";
import { myShareEntries, summarizeInsightsRange } from "../lib/insights";

// ux-audit #312-#316 (friend page) + #243 (Insights comparison).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const friend = read("app/friends/[id]/page.tsx");
const pencil = read("components/EditExpenseLink.tsx");
const insightsPage = read("app/insights/page.tsx");
const dashboard = read("app/dashboard/page.tsx");

describe("friend page (#312-#316)", () => {
  it("#312 placeholder identity: label rule, email once, pronouns after header", () => {
    expect(friend).toContain("const friendLabel = userLabel(friend as LabelUser, me.id)");
    expect(friend).not.toContain("friend.name");
    expect(friend).toContain('glyph={isInvitedPlaceholder ? "@" : undefined}');
    expect(friend).toContain("breakableEmail(friend.email)");
    expect(friend).toContain("invited · not signed up yet");
    // Header subline never repeats the email for a placeholder.
    const start = friend.indexOf("isInvitedPlaceholder ? (");
    const header = friend.slice(start, friend.indexOf(") : (", start));
    expect(header).not.toContain("friend.email");
    expect(friend).toContain("you covered for {them}");
    // Sibling surface: dashboard uses the same label rule + @ avatar.
    expect(dashboard).toContain("userLabel({ id: userId, ...u }, me.id)");
    expect(dashboard).not.toContain("u.name");
    expect(friend).toContain("scanSublabel={`Split with ${them}`}");
  });

  it("#313 foreign rows show the original-currency share and converted value", () => {
    expect(friend).toContain("≈ ${formatMoney(Math.abs(deltaCents), cur)}");
    expect(friend).toContain("Converted amounts use estimated rates; each row shows the share in its original currency.");
    expect(friend).toContain("if (e.currency === cur) return null;");
  });

  it("#314 third-party group rows explain themselves, effect reads group only", () => {
    expect(friend).toContain('"group only"');
    expect(friend).toContain("so this pair balance doesn't move");
    expect(friend).toContain("your share ${formatMoney(shareOf(e, me.id), e.currency)}");
  });

  it("#315 pencils and scope link share the 2px brand focus outline", () => {
    expect(pencil).toContain("focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand");
    expect(friend).toContain("hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand");
  });

  it("#316 ledger rows are a grid with the pencil inline in the title row", () => {
    expect(friend).toContain("grid-cols-[1.5rem_minmax(0,1fr)_7rem]");
    expect(friend).toContain("col-start-2 col-end-4 flex min-w-0 flex-wrap items-start");
    expect(friend).not.toContain('className="-ml-2 mt-0.5 flex items-center gap-1"');
    // 320px: group chip wraps below a min-width title instead of
    // squeezing it into mid-word breaks (verifier repair).
    expect(friend).toContain("max-[389px]:min-w-36");
    expect(friend).toContain("max-[389px]:order-4");
  });
});

describe("insights no-history comparison (#243)", () => {
  const now = new Date(Date.UTC(2026, 11, 16, 12));
  const exp = (id: string, date: string, category: string, cents: number) => ({
    id,
    description: id,
    category,
    currency: "USD",
    date: new Date(date + "T12:00:00Z"),
    voidedAt: null,
    group: null,
    paidById: "me",
    paidBy: { id: "me", name: "Me" },
    splits: [{ userId: "me", amountOwedInCents: cents, user: { id: "me", name: "Me" } }],
  });

  it("no earlier history: hasEarlierHistory false, nothing tagged new", () => {
    const entries = myShareEntries(
      [exp("a", "2026-12-10", "Travel", 5000), exp("b", "2026-12-12", "Dining out", 3000)],
      "me",
      "USD",
    );
    const s = summarizeInsightsRange(entries, { kind: "6m", month: null }, { type: "everyone" }, "me", now);
    expect(s.hasEarlierHistory).toBe(false);
    expect(s.previousTotalCents).toBe(0);
    expect(s.categories.every((c) => !c.isNew)).toBe(true);
    expect(insightsPage).toContain("No earlier spending to compare with yet.");
    // Category sublines suppress the same delta-as-total.
    expect(insightsPage).toContain("previousLabel={summary.hasEarlierHistory ? range.previousLabel : null}");
    expect(s.biggestJump).toBeNull();
  });

  it("category seen before the window is not new even if absent from the like-for-like window", () => {
    // Utilities on Nov 20: December view compares against Nov 1-19,
    // where utilities is absent — the old rule tagged it new.
    const entries = myShareEntries(
      [
        exp("u-nov", "2026-11-20", "Utilities", 4000),
        exp("u-dec", "2026-12-10", "Utilities", 4500),
        exp("t-dec", "2026-12-11", "Travel", 9000),
      ],
      "me",
      "USD",
    );
    const s = summarizeInsightsRange(entries, { kind: "month", month: "2026-12" }, { type: "everyone" }, "me", now);
    expect(s.hasEarlierHistory).toBe(true);
    expect(s.categories.find((c) => c.name === "Utilities")?.isNew).toBe(false);
    expect(s.categories.find((c) => c.name === "Travel")?.isNew).toBe(true);
  });
});
