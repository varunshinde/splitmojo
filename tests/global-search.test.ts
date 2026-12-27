import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import {
  addRecentSearch,
  buildSearchActions,
  matchScore,
  normalizeQuery,
  parseRecentSearches,
  rankByName,
  rankExpenses,
  type SearchExpense,
} from "../lib/search";

// Load .env.local BEFORE importing app modules (lib/db reads DATABASE_URL
// at import time). DB tests run against the test database via the
// test-DB runner and clean up everything they create.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

describe("search ranking (pure)", () => {
  it("scores exact > prefix > word prefix > substring > none", () => {
    expect(matchScore("Maya", "maya")).toBeGreaterThan(matchScore("Maya Chen", "maya"));
    expect(matchScore("Maya Chen", "maya")).toBeGreaterThan(matchScore("Chen Maya", "maya"));
    expect(matchScore("Chen Maya", "maya")).toBeGreaterThan(matchScore("Samaya", "maya"));
    expect(matchScore("Samaya", "maya")).toBeGreaterThan(0);
    expect(matchScore("Arjun", "maya")).toBe(0);
    expect(matchScore("Maya", "")).toBe(0);
  });

  it("ranks names best-first with a cap, ties keep input order", () => {
    const rows = [
      { name: "Samaya" },
      { name: "Maya Chen" },
      { name: "Maya" },
      { name: "Chen Maya" },
      { name: "Arjun" },
    ];
    expect(rankByName(rows, "maya", 3).map((r) => r.name)).toEqual(["Maya", "Maya Chen", "Chen Maya"]);
    expect(rankByName(rows, "zzz", 5)).toEqual([]);
  });

  it("ranks expenses by match strength, then most recent", () => {
    const base: Omit<SearchExpense, "id" | "description" | "date"> = {
      amountInCents: 100,
      myShareInCents: 50,
      currency: "USD",
      groupName: null,
      paidByName: "A",
      paidByMe: true,
      voided: false,
      hasReceipt: false,
    };
    const rows: SearchExpense[] = [
      { ...base, id: "1", description: "Team dinner", date: "2026-12-01" },
      { ...base, id: "2", description: "Dinner", date: "2026-01-01" },
      { ...base, id: "3", description: "Dinner party", date: "2026-06-01" },
      { ...base, id: "4", description: "Dinner party", date: "2026-11-01" },
    ];
    expect(rankExpenses(rows, "dinner", 8).map((r) => r.id)).toEqual(["2", "4", "3", "1"]);
  });

  it("multi-word queries match every token in any order, below phrase hits (#120)", () => {
    expect(matchScore("Priya Nair", "nair priya")).toBeGreaterThan(0);
    expect(matchScore("Team dinner at the noodle place", "noodle dinner")).toBeGreaterThan(0);
    // Exact phrase outranks token-only; partial tokens match nothing.
    expect(matchScore("Priya Nair", "priya nair")).toBeGreaterThan(matchScore("Priya Nair", "nair priya"));
    expect(matchScore("Priya Nair", "nair zzz")).toBe(0);
    expect(rankByName([{ name: "Priya Nair" }, { name: "Nair Priya" }], "nair priya", 5).map((r) => r.name))
      .toEqual(["Nair Priya", "Priya Nair"]);
    // Single-word scoring is unchanged.
    expect(matchScore("Maya Chen", "maya")).toBe(80);
  });

  it("normalizes queries", () => {
    expect(normalizeQuery("  maya   chen ")).toBe("maya chen");
    expect(normalizeQuery(null)).toBe("");
    expect(normalizeQuery("x".repeat(200))).toHaveLength(80);
  });
});

describe("search actions (pure)", () => {
  const friend = { id: "f1", name: "Maya", email: "m@example.com", pending: false, isPlaceholder: false };
  const group = { id: "g1", name: "Goa trip", invited: false };

  it("adds contextual actions for matched group and friend", () => {
    const actions = buildSearchActions("goa", [], [group]);
    expect(actions).toEqual([
      { kind: "add-expense-group", label: "+ Add expense in Goa trip", href: "/groups/g1?tab=expenses" },
    ]);
  });

  it("settle action only navigates to the settle page, never executes", () => {
    const actions = buildSearchActions("maya", [friend], []);
    const settle = actions.find((a) => a.kind === "settle-friend");
    expect(settle?.label).toBe("Settle up with Maya");
    expect(settle?.href).toBe("/settle?person=f1");
    expect(actions.find((a) => a.kind === "add-expense-friend")?.href).toBe("/expenses/new?friend=f1");
  });

  it("pending friend: add expense stays, settle is suppressed (#119)", () => {
    const pending = { ...friend, pending: true };
    expect(buildSearchActions("maya", [pending], []).map((a) => a.kind)).toEqual(["add-expense-friend"]);
    // Placeholder is not pending: settle stays.
    const placeholder = { ...friend, isPlaceholder: true };
    expect(buildSearchActions("maya", [placeholder], []).map((a) => a.kind))
      .toEqual(["add-expense-friend", "settle-friend"]);
  });

  it("invited group never captures the group action slot (#119)", () => {
    const invited = { id: "g2", name: "Ski invited", invited: true };
    const member = { id: "g3", name: "Ski member", invited: false };
    expect(buildSearchActions("ski", [], [invited])).toEqual([]);
    expect(buildSearchActions("ski", [], [invited, member])).toEqual([
      { kind: "add-expense-group", label: "+ Add expense in Ski member", href: "/groups/g3?tab=expenses" },
    ]);
  });

  it("offers scan/add only when the query asks for them", () => {
    expect(buildSearchActions("scan", [], []).map((a) => a.kind)).toEqual(["scan-receipt"]);
    expect(buildSearchActions("receipt", [], []).map((a) => a.kind)).toEqual(["scan-receipt"]);
    expect(buildSearchActions("add", [], []).map((a) => a.kind)).toEqual(["add-expense"]);
    expect(buildSearchActions("maya", [], [])).toEqual([]);
  });
});

describe("recent searches (pure, client-only)", () => {
  it("parses defensively", () => {
    expect(parseRecentSearches(null)).toEqual([]);
    expect(parseRecentSearches("not json")).toEqual([]);
    expect(parseRecentSearches('{"a":1}')).toEqual([]);
    expect(parseRecentSearches('["maya", 3, "  ", "goa"]')).toEqual(["maya", "goa"]);
  });

  it("prepends, dedupes case-insensitively, and caps at five", () => {
    let recents: string[] = [];
    for (const q of ["one", "two", "three", "four", "five", "six"]) recents = addRecentSearch(recents, q);
    expect(recents).toEqual(["six", "five", "four", "three", "two"]);
    expect(addRecentSearch(recents, "FOUR")).toEqual(["FOUR", "six", "five", "three", "two"]);
    expect(addRecentSearch(recents, "x")).toEqual(recents); // below min length
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("global search scoping/privacy (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, searchForUser: any;
  let userA: { id: string }, userB: { id: string }, userC: { id: string };
  const suffix = Date.now().toString(36);
  const tag = `zqx${suffix}`;

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    searchForUser = (await import("../lib/search-data")).searchForUser;
    userA = await prisma.user.create({ data: { name: `Searcher A ${tag}`, email: `search-a-${suffix}@example.com`, passwordHash: "x" } });
    userB = await prisma.user.create({ data: { name: `Hiddenperson ${tag}`, email: `search-b-${suffix}@example.com`, passwordHash: "x" } });
    userC = await prisma.user.create({ data: { name: `Friendof A ${tag}`, email: `search-c-${suffix}@example.com`, passwordHash: "x" } });
    const [a1, b1] = [userA.id, userC.id].sort();
    const [a2, b2] = [userB.id, userC.id].sort();
    await prisma.friendship.createMany({
      data: [
        { userAId: a1, userBId: b1, status: "ACCEPTED" }, // A-C: A's friend
        { userAId: a2, userBId: b2, status: "ACCEPTED" }, // B-C: not A's business
      ],
    });
    // B's private group (A is not a member) and A's own group.
    await prisma.group.create({
      data: { name: `Secretgroup ${tag}`, members: { create: [{ userId: userB.id }, { userId: userC.id }] } },
    });
    await prisma.group.create({
      data: { name: `Mygroup ${tag}`, members: { create: [{ userId: userA.id }] } },
    });
    // B/C expense A does not participate in; A/C expense A does.
    await prisma.expense.create({
      data: {
        description: `Secretexpense ${tag}`,
        amountInCents: 5000,
        paidById: userB.id,
        splits: { create: [{ userId: userB.id, amountOwedInCents: 2500 }, { userId: userC.id, amountOwedInCents: 2500 }] },
      },
    });
    // Paid by A but A is not in the split: share must be null (#257).
    await prisma.expense.create({
      data: {
        description: `Frontedonly ${suffix}`,
        amountInCents: 4000,
        paidById: userA.id,
        splits: { create: [{ userId: userC.id, amountOwedInCents: 4000 }] },
      },
    });
    await prisma.expense.create({
      data: {
        description: `Myexpense ${tag}`,
        amountInCents: 3000,
        paidById: userA.id,
        splits: { create: [{ userId: userA.id, amountOwedInCents: 1500 }, { userId: userC.id, amountOwedInCents: 1500 }] },
      },
    });
  });

  afterAll(async () => {
    const ids = [userA.id, userB.id, userC.id];
    await prisma.expense.deleteMany({ where: { paidById: { in: ids } } });
    await prisma.group.deleteMany({ where: { members: { some: { userId: { in: ids } } } } });
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  });

  it("user A cannot find user B's private group, expense, or friendship", async () => {
    const secret = await searchForUser(userA.id, "secret");
    expect(secret.groups).toEqual([]);
    expect(secret.expenses).toEqual([]);
    const hidden = await searchForUser(userA.id, "hiddenperson");
    expect(hidden.friends).toEqual([]);
    expect(hidden.actions).toEqual([]);
  });

  it("user A finds their own friend, group, and expense", async () => {
    const mine = await searchForUser(userA.id, tag);
    expect(mine.friends.map((f: { id: string }) => f.id)).toContain(userC.id);
    expect(mine.friends.map((f: { id: string }) => f.id)).not.toContain(userB.id);
    expect(mine.groups.map((g: { name: string }) => g.name)).toEqual([`Mygroup ${tag}`]);
    expect(mine.expenses.map((e: { description: string }) => e.description)).toEqual([`Myexpense ${tag}`]);
    // #257: exact split-row share, and null when paid but not in split.
    expect(mine.expenses[0].myShareInCents).toBe(1500);
    expect(mine.expenses[0].amountInCents).toBe(3000);
    const fronted = await searchForUser(userA.id, "frontedonly");
    expect(fronted.expenses).toHaveLength(1);
    expect(fronted.expenses[0].myShareInCents).toBeNull();
  });

  it("multi-word queries find reversed names and expenses; caps report hasMore (#120/#121)", async () => {
    const reversed = await searchForUser(userA.id, `${tag} friendof`);
    expect(reversed.friends.map((f: { id: string }) => f.id)).toContain(userC.id);
    const reversedExpense = await searchForUser(userA.id, `${tag} myexpense`);
    expect(reversedExpense.expenses.map((e: { description: string }) => e.description)).toEqual([`Myexpense ${tag}`]);
    expect(reversedExpense.hasMore.expenses).toBe(false);
    // Six matching groups, cap five: hasMore must say so.
    for (let i = 0; i < 6; i++) {
      await prisma.group.create({
        data: { name: `Capgroup${tag} ${i}`, members: { create: [{ userId: userA.id }] } },
      });
    }
    const capped = await searchForUser(userA.id, `capgroup${tag}`);
    expect(capped.groups).toHaveLength(5);
    expect(capped.hasMore.groups).toBe(true);
  });

  it("short queries return nothing", async () => {
    const r = await searchForUser(userA.id, "z");
    expect(r).toEqual({ friends: [], groups: [], expenses: [], actions: [], hasMore: { friends: false, groups: false, expenses: false } });
  });
});
