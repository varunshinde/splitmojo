import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Admin demo-data tool: generation records every row in a manifest,
// removal deletes manifest rows only (balances return exactly to their
// pre-demo values, real rows survive), overlapping active batches are
// refused, and non-admins get NEXT_NOT_FOUND from both actions.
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.60" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: vi.fn(async () => ({ ok: true, dev: true })),
  getAppUrl: () => "http://localhost:3000",
  escapeHtml: (s: string) => s,
  verificationEmailHtml: (link: string) => link,
  resetEmailHtml: (link: string) => link,
  existingAccountEmailHtml: () => "existing-account notice",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "signin-alert",
  friendInviteEmailHtml: (inviter: string, link: string) => link,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => link,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("admin demo data (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any, demo: any, balances: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const userIds: string[] = [];
  const batchIds: string[] = [];
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return ""; } catch (e) { return (e as Error).message; }
  };

  async function makeUser(label: string, flags: Record<string, boolean> = {}) {
    // Not @example.com: demo targets must be real accounts.
    const email = `demodata-${label}-${suffix}@test.splitmojo.invalid`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    const user = await prisma.user.create({
      data: { name: `Demo Test ${label}`, email, passwordHash, emailVerifiedAt: new Date(), ...flags },
    });
    userIds.push(user.id);
    return user;
  }

  async function signInAs(userId: string) {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({
      data: { userId, tokenHash: authUtils.hashToken(token), expiresAt: authUtils.sessionExpiry() },
    });
    jar.set("session", token);
  }

  /** Target's pairwise nets + row counts that demo data must restore. */
  async function snapshot(targetId: string) {
    const expenses = await prisma.expense.findMany({
      where: { OR: [{ paidById: targetId }, { splits: { some: { userId: targetId } } }] },
      include: { splits: true },
    });
    const settlements = await prisma.settlement.findMany({
      where: { OR: [{ fromUserId: targetId }, { toUserId: targetId }] },
    });
    const nets = [...balances.pairwiseNets(targetId, expenses, settlements).entries()].sort();
    return {
      nets,
      expenses: expenses.length,
      settlements: settlements.length,
      friendships: await prisma.friendship.count({
        where: { OR: [{ userAId: targetId }, { userBId: targetId }] },
      }),
      memberships: await prisma.groupMember.count({ where: { userId: targetId } }),
    };
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/admin/demo/actions");
    authUtils = await import("../lib/auth-utils");
    demo = await import("../lib/demo-data");
    balances = await import("../lib/balances");
  }, 60000);

  afterAll(async () => {
    for (const id of batchIds) {
      await demo.removeDemoBatch(prisma, id).catch(() => {});
      await prisma.demoBatch.deleteMany({ where: { id } }).catch(() => {});
    }
    await prisma.adminAuditLog.deleteMany({ where: { adminId: { in: userIds } } }).catch(() => {});
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("plan preview counts match the generated manifest, splits sum exactly", async () => {
    const admin = await makeUser("boss", { isAdmin: true });
    const target = await makeUser("target");
    const plan = demo.planDemoBatch(["friends", "groups", "expenses", "settlements", "multiCurrency", "insights", "extras"]);
    const result = await demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id,
      kinds: ["friends", "groups", "expenses", "settlements", "multiCurrency", "insights", "extras"],
    });
    batchIds.push(result.batchId);
    expect(result.totalRows).toBe(plan.totalRows);
    expect(result.counts).toEqual(plan.counts);
    expect(await prisma.demoRow.count({ where: { batchId: result.batchId } })).toBe(plan.totalRows);

    // Every generated expense's splits sum to its total (all modes).
    const manifest = await prisma.demoRow.findMany({ where: { batchId: result.batchId, table: "Expense" } });
    const expenses = await prisma.expense.findMany({
      where: { id: { in: manifest.map((m: { rowId: string }) => m.rowId) } },
      include: { splits: true, items: true },
    });
    expect(expenses.length).toBe(plan.counts.Expense);
    for (const e of expenses) {
      expect(e.splits.reduce((a: number, s: { amountOwedInCents: number }) => a + s.amountOwedInCents, 0)).toBe(e.amountInCents);
    }
    expect(expenses.some((e: { voidedAt: Date | null }) => e.voidedAt)).toBe(true);
    expect(expenses.some((e: { items: unknown[] }) => e.items.length > 0)).toBe(true);
    expect(new Set(expenses.map((e: { currency: string }) => e.currency))).toEqual(
      new Set(["USD", "EUR", "GBP", "INR", "JPY"]));
    // Insights history reaches back about 6 months.
    const oldest = Math.min(...expenses.map((e: { date: Date }) => e.date.getTime()));
    expect(Date.now() - oldest).toBeGreaterThan(150 * 86_400_000);

    // Demo users are labeled, verified, and cannot sign in.
    const demoUsers = await prisma.user.findMany({
      where: { id: { in: (await prisma.demoRow.findMany({ where: { batchId: result.batchId, table: "User" } }))
        .map((m: { rowId: string }) => m.rowId) } },
    });
    expect(demoUsers.length).toBe(6);
    for (const u of demoUsers) {
      expect(u.name.endsWith("(demo)")).toBe(true);
      expect(u.email.endsWith("@example.com")).toBe(true);
      expect(u.passwordHash).toBe(demo.DEMO_PASSWORD_HASH);
      expect(u.emailVerifiedAt).not.toBeNull();
    }
    // Settlements include confirmed and pending.
    const settlements = await prisma.settlement.findMany({
      where: { OR: [{ fromUserId: target.id }, { toUserId: target.id }] },
    });
    expect(new Set(settlements.map((s: { status: string }) => s.status))).toEqual(new Set(["CONFIRMED", "PENDING"]));
  }, 60000);

  it("removal restores balances exactly and keeps real rows", async () => {
    const admin = await makeUser("boss2", { isAdmin: true });
    const target = await makeUser("target2");
    const realFriend = await makeUser("realfriend");
    // Real (non-manifest) expense + friendship that must survive.
    const [a, b] = target.id < realFriend.id ? [target.id, realFriend.id] : [realFriend.id, target.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED" } });
    const realExpense = await prisma.expense.create({
      data: {
        description: "Real dinner", amountInCents: 4000, currency: "USD",
        paidById: target.id, category: "Dining out",
        splits: { create: [
          { userId: target.id, amountOwedInCents: 2000 },
          { userId: realFriend.id, amountOwedInCents: 2000 },
        ] },
      },
    });
    const before = await snapshot(target.id);
    expect(before.nets).toEqual([[realFriend.id, 2000]]);

    const result = await demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id,
      kinds: ["friends", "groups", "expenses", "settlements", "multiCurrency", "insights", "extras"],
    });
    batchIds.push(result.batchId);
    const during = await snapshot(target.id);
    expect(during.expenses).toBeGreaterThan(before.expenses);
    expect(during.nets.length).toBeGreaterThan(1);

    const removed = await demo.removeDemoBatch(prisma, result.batchId);
    expect(removed.alreadyRemoved).toBe(false);
    expect(removed.totalDeleted).toBe(result.totalRows);
    const after = await snapshot(target.id);
    expect(after).toEqual(before);
    expect(await prisma.expense.findUnique({ where: { id: realExpense.id } })).not.toBeNull();
    expect(await prisma.user.findUnique({ where: { id: target.id } })).not.toBeNull();
    const batch = await prisma.demoBatch.findUnique({ where: { id: result.batchId } });
    expect(batch.removedAt).not.toBeNull();

    // Removing again is a graceful no-op.
    const again = await demo.removeDemoBatch(prisma, result.batchId);
    expect(again.alreadyRemoved).toBe(true);
    expect(await snapshot(target.id)).toEqual(before);
  }, 60000);

  it("refuses overlapping active batch kinds, allows disjoint kinds", async () => {
    const admin = await makeUser("boss3", { isAdmin: true });
    const target = await makeUser("target3");
    const first = await demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id, kinds: ["friends", "groups", "expenses"],
    });
    batchIds.push(first.batchId);
    await expect(demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id, kinds: ["expenses"],
    })).rejects.toThrow(/already has an active demo batch/);
    // Settlements pull in friends, which overlaps too.
    await expect(demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id, kinds: ["settlements"],
    })).rejects.toThrow(/already has an active demo batch/);
    // After removal the same kinds can be generated again.
    await demo.removeDemoBatch(prisma, first.batchId);
    const second = await demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id, kinds: ["friends"],
    });
    batchIds.push(second.batchId);
    expect(second.kinds).toEqual(["friends"]);
  }, 60000);

  it("removal refuses when real rows reference demo rows", async () => {
    const admin = await makeUser("boss4", { isAdmin: true });
    const target = await makeUser("target4");
    const result = await demo.generateDemoBatch(prisma, {
      targetUserId: target.id, adminId: admin.id, kinds: ["friends"],
    });
    batchIds.push(result.batchId);
    const demoUserId = (await prisma.demoRow.findFirst({
      where: { batchId: result.batchId, table: "User" },
    })).rowId;
    const realExpense = await prisma.expense.create({
      data: {
        description: "Real expense with demo friend", amountInCents: 1000,
        paidById: target.id, category: "General",
        splits: { create: [
          { userId: target.id, amountOwedInCents: 500 },
          { userId: demoUserId, amountOwedInCents: 500 },
        ] },
      },
    });
    await expect(demo.removeDemoBatch(prisma, result.batchId))
      .rejects.toThrow(/Cannot remove this demo batch yet/);
    // Nothing was deleted: demo user and batch still active.
    expect(await prisma.user.findUnique({ where: { id: demoUserId } })).not.toBeNull();
    expect((await prisma.demoBatch.findUnique({ where: { id: result.batchId } })).removedAt).toBeNull();
    await prisma.expense.delete({ where: { id: realExpense.id } });
    const removed = await demo.removeDemoBatch(prisma, result.batchId);
    expect(removed.totalDeleted).toBe(result.totalRows);
  }, 60000);

  it("non-admin gets NEXT_NOT_FOUND; admin action needs typed email and audits", async () => {
    const plain = await makeUser("plain");
    const admin = await makeUser("boss5", { isAdmin: true });
    const target = await makeUser("target5");

    await signInAs(plain.id);
    await expect(actions.generateDemoAction(form({
      targetUserId: target.id, kinds: ["friends"], confirmEmail: target.email,
    }))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(actions.removeDemoAction(form({
      batchId: "whatever", confirmEmail: target.email,
    }))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(await prisma.demoBatch.count({ where: { targetUserId: target.id } })).toBe(0);

    await signInAs(admin.id);
    const wrong = await redirectOf(actions.generateDemoAction(form({
      targetUserId: target.id, kinds: ["friends"], confirmEmail: "nope@test.splitmojo.invalid",
    })));
    expect(decodeURIComponent(wrong)).toContain("type the target account's exact email");
    expect(await prisma.demoBatch.count({ where: { targetUserId: target.id } })).toBe(0);

    const ok = await redirectOf(actions.generateDemoAction(form({
      targetUserId: target.id, kinds: ["friends", "groups", "expenses"], confirmEmail: target.email,
    })));
    expect(decodeURIComponent(ok)).toContain("Demo batch created");
    const batch = await prisma.demoBatch.findFirst({ where: { targetUserId: target.id } });
    batchIds.push(batch.id);
    const audit = await prisma.adminAuditLog.findFirst({
      where: { adminId: admin.id, action: "demo.generate", targetId: batch.id },
    });
    expect(audit).not.toBeNull();

    const removedMsg = await redirectOf(actions.removeDemoAction(form({
      batchId: batch.id, confirmEmail: target.email,
    })));
    expect(decodeURIComponent(removedMsg)).toContain("Demo batch removed");
    expect((await prisma.demoBatch.findUnique({ where: { id: batch.id } })).removedAt).not.toBeNull();
    expect(await prisma.adminAuditLog.findFirst({
      where: { adminId: admin.id, action: "demo.remove", targetId: batch.id },
    })).not.toBeNull();
  }, 60000);
});
