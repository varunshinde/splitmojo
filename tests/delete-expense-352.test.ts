import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// #352: Delete expense must be discoverable on personal/friend expenses
// (edit page + friend rows, consistent with group/receipt), remove the
// expense from normal views/search, stop balances, record activity,
// and allow payer/deleter restore. Non-participants cannot delete.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
}
process.env.TRUST_PROXY = "1";
const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = (globalThis as Record<string, unknown>).__cookieJar as Map<string, string>;
      const value = v.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).set(name, value); },
    delete: (name: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).delete(name); },
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.52" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("#352 delete discoverability (source)", () => {
  it("edit, friend, group and receipt surfaces all offer Delete expense", () => {
    expect(read("app/expenses/[id]/edit/page.tsx")).toContain("Delete this expense");
    expect(read("app/expenses/[id]/edit/page.tsx")).toContain("DeleteExpenseButton");
    expect(read("app/friends/[id]/page.tsx")).toContain("DeleteExpenseButton");
    expect(read("app/groups/[id]/page.tsx")).toContain("DeleteExpenseButton");
    expect(read("app/receipts/[id]/page.tsx")).toContain("Delete this expense");
    expect(read("components/DeleteExpenseButton.tsx")).toContain("Delete expense");
    expect(read("components/DeleteExpenseButton.tsx")).toContain("stop counting toward everyone's balances");
  });
  it("deleted rows are filtered from friend/group/activity/search normal views", () => {
    expect(read("app/friends/[id]/page.tsx")).toContain("expenses.filter((e) => !e.voidedAt)");
    expect(read("app/groups/[id]/page.tsx")).toContain("visibleExpenses");
    expect(read("lib/data.ts")).toContain("voidedAt: null, ...partyExpenses(userId)");
    expect(read("lib/search-data.ts")).toContain("{ voidedAt: null }");
    expect(read("app/activity/page.tsx")).toContain("expense deleted — doesn't count");
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;
run("#352 delete semantics (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any, balances: any, searchForUser: any, getMyRecentActivityRecords: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let alice: any, bob: any, stranger: any, group: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const tag = `del352${suffix}`;
  let tokenA = "", tokenB = "", tokenS = "";
  let friendExpenseId = "", groupExpenseId = "";
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  const net = async () => {
    const expenses = await prisma.expense.findMany({
      where: { OR: [{ paidById: alice.id }, { paidById: bob.id }] },
      include: { splits: true },
    });
    return balances.netBetween(alice.id, bob.id, expenses, []);
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    balances = await import("../lib/balances");
    authUtils = await import("../lib/auth-utils");
    searchForUser = (await import("../lib/search-data")).searchForUser;
    getMyRecentActivityRecords = (await import("../lib/data")).getMyRecentActivityRecords;
    alice = await prisma.user.create({ data: { name: "Alice", email: `d352-alice-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    bob = await prisma.user.create({ data: { name: "Bob", email: `d352-bob-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    stranger = await prisma.user.create({ data: { name: "Stranger", email: `d352-stranger-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    const [a, b] = alice.id < bob.id ? [alice.id, bob.id] : [bob.id, alice.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED" } });
    group = await prisma.group.create({ data: { name: `Trip ${tag}`, baseCurrency: "USD", members: { create: [{ userId: alice.id, status: "MEMBER" }, { userId: bob.id, status: "MEMBER" }] } } });
    tokenA = authUtils.generateSessionToken(); tokenB = authUtils.generateSessionToken(); tokenS = authUtils.generateSessionToken();
    await prisma.session.createMany({ data: [
      { tokenHash: authUtils.hashToken(tokenA), userId: alice.id, expiresAt: authUtils.sessionExpiry() },
      { tokenHash: authUtils.hashToken(tokenB), userId: bob.id, expiresAt: authUtils.sessionExpiry() },
      { tokenHash: authUtils.hashToken(tokenS), userId: stranger.id, expiresAt: authUtils.sessionExpiry() },
    ] });
    jar.set("session", tokenA);
    await expect(actions.addExpenseForm(form({
      context: "friends", description: `${tag} lunch`, amount: "100.00", currency: "USD",
      paidById: alice.id, participantIds: [alice.id, bob.id],
    }))).rejects.toThrow(/NEXT_REDIRECT/);
    friendExpenseId = (await prisma.expense.findFirst({ where: { description: `${tag} lunch` } })).id;
    const ge = await prisma.expense.create({
      data: {
        description: `${tag} hotel`, amountInCents: 20000, currency: "USD", paidById: bob.id, groupId: group.id,
        splits: { create: [{ userId: alice.id, amountOwedInCents: 10000 }, { userId: bob.id, amountOwedInCents: 10000 }] },
      },
    });
    groupExpenseId = ge.id;
  }, 60000);

  afterAll(async () => {
    await prisma.group.deleteMany({ where: { id: group.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [alice.id, bob.id, stranger.id] } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("non-participant cannot delete; participant delete hides it and zeroes its balance", async () => {
    expect(await net()).toBe(-5000); // +50 friend, -100 group
    jar.set("session", tokenS);
    await expect(actions.deleteExpenseForm(form({ expenseId: friendExpenseId }))).rejects.toThrow(/expense not found/);
    expect((await searchForUser(alice.id, tag)).expenses.map((e: { id: string }) => e.id)).toContain(friendExpenseId);

    jar.set("session", tokenB); // participant, not payer
    await expect(actions.deleteExpenseForm(form({ expenseId: friendExpenseId }))).rejects.toThrow(/NEXT_REDIRECT.*expense_deleted/);
    const e = await prisma.expense.findUnique({ where: { id: friendExpenseId }, include: { splits: true } });
    expect(e.voidedAt).not.toBeNull();
    expect(e.splits).toHaveLength(2); // audit/restore safety kept
    expect(await net()).toBe(-10000);
    // Hidden from search + activity expense rows; deletion recorded.
    expect((await searchForUser(alice.id, tag)).expenses.map((x: { id: string }) => x.id)).not.toContain(friendExpenseId);
    const records = await getMyRecentActivityRecords(alice.id, 100);
    expect(records.expenses.map((x: { id: string }) => x.id)).not.toContain(friendExpenseId);
    const act = await prisma.activity.findFirst({ where: { type: "expense_voided", userId: bob.id }, orderBy: { createdAt: "desc" } });
    expect(act.message).toContain("deleted");
    expect(act.data.expenseId).toBe(friendExpenseId);
    expect(act.data.participantIds).toEqual(expect.arrayContaining([alice.id, bob.id]));
  });

  it("deleter can restore; group expense delete also stops counting", async () => {
    jar.set("session", tokenB);
    await expect(actions.restoreExpenseForm(form({ expenseId: friendExpenseId }))).rejects.toThrow(/NEXT_REDIRECT.*expense_restored/);
    expect(await net()).toBe(-5000);
    expect((await searchForUser(alice.id, tag)).expenses.map((x: { id: string }) => x.id)).toContain(friendExpenseId);

    jar.set("session", tokenA);
    await expect(actions.deleteExpenseForm(form({ expenseId: groupExpenseId }))).rejects.toThrow(/NEXT_REDIRECT.*expense_deleted/);
    expect(await net()).toBe(5000);
  });
});
