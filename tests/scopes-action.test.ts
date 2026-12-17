import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// #125 (DB): recording an "Everything" payment allocates one PENDING
// settlement row per scope, recomputed server-side; confirming them
// settles each scope and leaves no residual. A tampered scope is
// refused and records nothing.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.27" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

const hasDb = !!process.env.DATABASE_URL?.includes("splitmojo_test");
const run = hasDb ? describe : describe.skip;

run("#125: scope allocation recording (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any, scopes: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let alice: any, bob: any, goa: any, apt: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  let tokenA = "", tokenB = "";

  const breakdown = async () => {
    const [outsideExpenses, outsideSettlements, groups] = await Promise.all([
      prisma.expense.findMany({ where: { groupId: null, paidById: { in: [alice.id, bob.id] } }, include: { splits: true } }),
      prisma.settlement.findMany({ where: { groupId: null, fromUserId: { in: [alice.id, bob.id] } } }),
      prisma.group.findMany({ where: { id: { in: [goa.id, apt.id] } }, include: { expenses: { include: { splits: true } }, settlements: true } }),
    ]);
    return scopes.scopeBreakdown(alice.id, bob.id, outsideExpenses, outsideSettlements,
      groups.map((g: any) => ({ id: g.id, name: g.name, expenses: g.expenses, settlements: g.settlements })));
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    scopes = await import("../lib/scopes");
    alice = await prisma.user.create({ data: { name: "Scope Alice", email: `scope-alice-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    bob = await prisma.user.create({ data: { name: "Scope Bob", email: `scope-bob-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    const [a, b] = alice.id < bob.id ? [alice.id, bob.id] : [bob.id, alice.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: alice.id } });
    const mkGroup = async (name: string) =>
      prisma.group.create({
        data: { name, baseCurrency: "USD", members: { create: [{ userId: alice.id, status: "MEMBER" }, { userId: bob.id, status: "MEMBER" }] } },
      });
    goa = await mkGroup("Scope Goa");
    apt = await mkGroup("Scope Apartment");
    const exp = (desc: string, total: number, groupId: string | null) =>
      prisma.expense.create({
        data: {
          description: desc, amountInCents: total, currency: "USD", paidById: alice.id, groupId, date: new Date(),
          splits: { create: [
            { userId: alice.id, amountOwedInCents: total / 2 },
            { userId: bob.id, amountOwedInCents: total / 2 },
          ] },
        },
      });
    await exp("Outside dinner", 10000, null); // bob owes alice 50 outside
    await exp("Goa dinner", 8000, goa.id); // bob owes alice 40 in Goa
    await exp("Apartment rent", 6000, apt.id); // bob owes alice 30 in Apartment
    tokenA = authUtils.generateSessionToken();
    tokenB = authUtils.generateSessionToken();
    await prisma.session.createMany({
      data: [
        { tokenHash: authUtils.hashToken(tokenA), userId: alice.id, expiresAt: authUtils.sessionExpiry() },
        { tokenHash: authUtils.hashToken(tokenB), userId: bob.id, expiresAt: authUtils.sessionExpiry() },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.group.deleteMany({ where: { id: { in: [goa?.id, apt?.id].filter(Boolean) } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [alice?.id, bob?.id].filter(Boolean) } } }).catch(() => {});
  }, 60_000);

  it("tampered scope records nothing", async () => {
    jar.set("session", tokenB);
    await expect(
      actions.recordSettlementForm(form({
        fromUserId: bob.id, toUserId: alice.id, amount: "120.00", currency: "USD",
        scope: "group:does-not-exist", originScope: "outside", back: "/settle",
      })),
    ).rejects.toThrow(/scope is not available/);
    expect(await prisma.settlement.count({ where: { fromUserId: bob.id } })).toBe(0);
  }, 60_000);

  it("Everything allocates one pending row per scope; confirming settles all", async () => {
    const before = await breakdown();
    expect(before.totalCents).toBe(12000);
    jar.set("session", tokenB);
    await expect(
      actions.recordSettlementForm(form({
        fromUserId: bob.id, toUserId: alice.id, amount: "120.00", currency: "USD",
        scope: "everything", originScope: `group:${goa.id}`, back: "/settle",
      })),
    ).rejects.toThrow(/NEXT_REDIRECT/);
    const pending = await prisma.settlement.findMany({
      where: { fromUserId: bob.id, status: "PENDING" },
      orderBy: { amountInCents: "desc" },
    });
    expect(pending.map((s: any) => [s.groupId, s.amountInCents])).toEqual([
      [null, 5000],
      [goa.id, 4000],
      [apt.id, 3000],
    ]);
    // Pending moves nothing.
    expect((await breakdown()).totalCents).toBe(12000);
    // Recorder cannot confirm; counterparty confirms each leg.
    await expect(
      actions.confirmSettlementForm(form({ settlementId: pending[0].id, back: "/settle" })),
    ).rejects.toThrow(/cannot confirm your own/);
    jar.set("session", tokenA);
    for (const leg of pending) {
      await expect(
        actions.confirmSettlementForm(form({ settlementId: leg.id, back: "/settle" })),
      ).rejects.toThrow(/NEXT_REDIRECT/);
    }
    const after = await breakdown();
    expect(after.totalCents).toBe(0);
    expect(after.rows.every((row: any) => row.netCents === 0)).toBe(true);
    expect(after.rows.filter((row: any) => row.groupId).every((row: any) => row.groupAllSettled)).toBe(true);
  }, 60_000);
});
