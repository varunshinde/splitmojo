import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Scan-first itemization: reviewed line items with per-item assignments
// persist on the expense, and "Split by these items" drives the splits
// (un-itemized remainder splits equally). Runs against splitmojo_test
// via the guarded runner; teardown leaves zero residue.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
}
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.78" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: async () => ({ ok: true }),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: () => "verify",
  existingAccountEmailHtml: () => "existing",
  resetEmailHtml: () => "reset",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "alert",
  friendInviteEmailHtml: () => "invite",
  friendRequestEmailHtml: () => "request",
  groupInviteEmailHtml: () => "group invite",
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("scanned items drive the split (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let userA: any, userB: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    userA = await prisma.user.create({ data: { name: "Scan A", email: `scan-a-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    userB = await prisma.user.create({ data: { name: "Scan B", email: `scan-b-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    const tokenA = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(tokenA), userId: userA.id, expiresAt: authUtils.sessionExpiry() } });
    jar.set("session", tokenA);
    const [a, b] = userA.id < userB.id ? [userA.id, userB.id] : [userB.id, userA.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: userA.id } });
  }, 60000);

  afterAll(async () => {
    const ids = [userA.id, userB.id];
    const exps = await prisma.expense.findMany({
      where: { OR: [{ paidById: { in: ids } }, { splits: { some: { userId: { in: ids } } } }] },
      select: { id: true },
    }).catch(() => []);
    const expIds = exps.map((e: { id: string }) => e.id);
    if (expIds.length) {
      await prisma.expenseItem.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.expenseSplit.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.activity.deleteMany({ where: { OR: [{ userId: { in: ids } }, { subjectId: { in: ids } }] } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { id: { in: expIds } } }).catch(() => {});
    }
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("persists assigned items and splits by them (remainder equal)", async () => {
    // Total 30.00: Latte 6.00 (B only), Sandwich 14.00 (shared),
    // remainder 10.00 tax/tip splits equally.
    // A owes 7.00 + 5.00 = 12.00; B owes 6.00 + 7.00 + 5.00 = 18.00.
    await expect(actions.addExpenseForm(form({
      context: "friends", description: "Scanned cafe", amount: "30.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "equal",
      useItemSplit: "1",
      scannedItems: JSON.stringify([
        { description: "Latte", amountInCents: 600, assignedToUserIds: [userB.id] },
        { description: "Sandwich", amountInCents: 1400, assignedToUserIds: [] },
        { description: "Bogus", amountInCents: -5, assignedToUserIds: [] },
        { description: "Stranger item", amountInCents: 100, assignedToUserIds: ["not-a-participant"] },
      ]),
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);

    const e = await prisma.expense.findFirst({
      where: { description: "Scanned cafe" },
      include: { splits: true, items: true },
    });
    expect(e).toBeTruthy();
    expect(e.splits.find((s: { userId: string }) => s.userId === userA.id).amountOwedInCents).toBe(1200);
    expect(e.splits.find((s: { userId: string }) => s.userId === userB.id).amountOwedInCents).toBe(1800);
    const latte = e.items.find((i: { description: string }) => i.description === "Latte");
    expect(latte.assignedToUserIds).toEqual([userB.id]);
    expect(latte.assignedToUserId).toBe(userB.id);
    const sandwich = e.items.find((i: { description: string }) => i.description === "Sandwich");
    expect(sandwich.assignedToUserIds).toEqual([]);
    // Invalid amount dropped; stranger assignment filtered to everyone.
    expect(e.items.find((i: { description: string }) => i.description === "Bogus")).toBeUndefined();
    const stranger = e.items.find((i: { description: string }) => i.description === "Stranger item");
    expect(stranger.assignedToUserIds).toEqual([]);
  }, 30000);

  it("items over the total redirect with an error instead of saving", async () => {
    await expect(actions.addExpenseForm(form({
      context: "friends", description: "Over total scan", amount: "10.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "equal",
      useItemSplit: "1",
      scannedItems: JSON.stringify([
        { description: "Feast", amountInCents: 5000, assignedToUserIds: [] },
      ]),
    }))).rejects.toThrow(/items_exceed_total/);
    const e = await prisma.expense.findFirst({ where: { description: "Over total scan" } });
    expect(e).toBeNull();
  }, 30000);
});
