import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Dec 2026 batch: shares split math (pure), plus DB-backed checks for
// unequal splits with a pending friend, the feedback limits, the
// disposable-domain block, and the cleanup rules.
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.77" }),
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

import { computeSplit, sharesSplit } from "../lib/splits";
import { isDisposableEmail } from "../lib/disposable-domains";

describe("shares split math (pure)", () => {
  it("weights the total and keeps the cent sum exact", () => {
    const out = sharesSplit(10001, [
      { userId: "a", shares: 2 },
      { userId: "b", shares: 1 },
      { userId: "c", shares: 1 },
    ]);
    expect(out.reduce((s, x) => s + x.amountOwedInCents, 0)).toBe(10001);
    expect(out[0].amountOwedInCents).toBeGreaterThan(out[1].amountOwedInCents);
    expect(out[1].amountOwedInCents).toBe(out[2].amountOwedInCents);
  });
  it("rejects zero / non-integer weights", () => {
    expect(() => sharesSplit(100, [{ userId: "a", shares: 0 }])).toThrow(/share weight/);
    expect(() => computeSplit(100, "shares", [{ userId: "a", shares: 1.5 }])).toThrow(/share weight/);
  });
  it("disposable domains are detected", () => {
    expect(isDisposableEmail("bot@mailinator.com")).toBe(true);
    expect(isDisposableEmail("real@gmail.com")).toBe(false);
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("pending splits, feedback, cleanup (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, feedbackActions: any, authActions: any, cleanup: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let userA: any, userB: any, bogus: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  let tokenA = "";

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    feedbackActions = await import("../app/feedback/actions");
    authActions = await import("../app/auth-actions");
    cleanup = await import("../lib/cleanup");
    authUtils = await import("../lib/auth-utils");
    userA = await prisma.user.create({ data: { name: "Split A", email: `psplit-a-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    userB = await prisma.user.create({ data: { name: "Split B", email: `psplit-b-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    // A never-claimed signup, 10 days old, no activity: cleanup bait.
    bogus = await prisma.user.create({ data: { name: "Bogus", email: `bogus-${suffix}@example.com`, createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000) } });
    tokenA = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(tokenA), userId: userA.id, expiresAt: authUtils.sessionExpiry() } });
    jar.set("session", tokenA);
    // Pending request A -> B.
    const [a, b] = userA.id < userB.id ? [userA.id, userB.id] : [userB.id, userA.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "PENDING", requestedById: userA.id } });
  }, 60000);

  afterAll(async () => {
    // Teardown MUST leave zero residue in the production database —
    // these tests run against the live DB, and an earlier version of
    // this file leaked its feedback rows into the admin inbox because
    // the user delete silently failed on expense FKs. Delete in
    // dependency order: feedback (user-visible!) first, then splits and
    // expenses involving the test users, friendships, sessions, users.
    const ids = [userA.id, userB.id, bogus.id];
    await prisma.feedback.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    const exps = await prisma.expense.findMany({
      where: { OR: [{ paidById: { in: ids } }, { splits: { some: { userId: { in: ids } } } }] },
      select: { id: true },
    }).catch(() => []);
    const expIds = exps.map((e: { id: string }) => e.id);
    if (expIds.length) {
      await prisma.expenseSplit.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.activity.deleteMany({ where: { groupId: null, OR: [{ userId: { in: ids } }, { subjectId: { in: ids } }] } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { id: { in: expIds } } }).catch(() => {});
    }
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("percentage split with a PENDING friend works and sums exactly", async () => {
    await expect(actions.addExpenseForm(form({
      context: "friends", description: "Rent split", amount: "100.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "percentage",
      [`pct_${userA.id}`]: "70", [`pct_${userB.id}`]: "30",
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    const e = await prisma.expense.findFirst({ where: { description: "Rent split" }, include: { splits: true } });
    expect(e.splits.find((s: { userId: string }) => s.userId === userB.id).amountOwedInCents).toBe(3000);
  }, 30000);

  it("shares split with a PENDING friend works (2:1)", async () => {
    await expect(actions.addExpenseForm(form({
      context: "friends", description: "Shares dinner", amount: "90.00", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id], mode: "shares",
      [`share_${userA.id}`]: "2", [`share_${userB.id}`]: "1",
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    const e = await prisma.expense.findFirst({ where: { description: "Shares dinner" }, include: { splits: true } });
    expect(e.splits.find((s: { userId: string }) => s.userId === userB.id).amountOwedInCents).toBe(3000);
    expect(e.splits.find((s: { userId: string }) => s.userId === userA.id).amountOwedInCents).toBe(6000);
  }, 30000);

  it("a total stranger (no friendship row) is still rejected", async () => {
    const stranger = await prisma.user.create({ data: { name: "Stranger", email: `stranger-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    try {
      await expect(actions.addExpenseForm(form({
        context: "friends", description: "Nope", amount: "5.00", currency: "USD",
        paidById: userA.id, participantIds: [stranger.id],
      }))).rejects.toThrow(/not in scope/);
    } finally {
      await prisma.user.delete({ where: { id: stranger.id } }).catch(() => {});
    }
  }, 30000);

  it("feedback: saves, enforces the 1000-char cap and the daily limit", async () => {
    await expect(feedbackActions.submitFeedbackForm(form({ category: "idea", message: "Dark mode please" })))
      .rejects.toThrow(/feedback\?notice=feedback_sent/);
    const saved = await prisma.feedback.findFirst({ where: { userId: userA.id } });
    expect(saved.message).toBe("Dark mode please");
    await expect(feedbackActions.submitFeedbackForm(form({ category: "bug", message: "x".repeat(1001) })))
      .rejects.toThrow(/feedback_too_long/);
    // Fill the remaining daily quota (1 used, limit 5) then get throttled.
    for (let i = 0; i < 4; i++) {
      await expect(feedbackActions.submitFeedbackForm(form({ category: "other", message: `msg ${i}` })))
        .rejects.toThrow(/feedback_sent/);
    }
    await expect(feedbackActions.submitFeedbackForm(form({ category: "other", message: "one too many" })))
      .rejects.toThrow(/feedback_throttled/);
  }, 30000);

  it("signup with a disposable domain creates no account", async () => {
    const email = `bot-${suffix}@mailinator.com`;
    await expect(authActions.signupAction(form({ name: "Bot", email }))).rejects.toThrow(/disposable_email/);
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  }, 30000);

  it("cleanup deletes the stale unclaimed signup but keeps real users", async () => {
    const result = await cleanup.runCleanup();
    expect(result.unclaimedSignupsDeleted).toBeGreaterThanOrEqual(1);
    expect(await prisma.user.findUnique({ where: { id: bogus.id } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: userA.id } })).not.toBeNull();
  }, 30000);
});
