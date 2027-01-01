import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Expense editing (the group page used to render expenses completely
// read-only — no edit path existed anywhere for them):
//  - only the payer can change amount/splits; a participant is
//    view-only for money and the payer edit writes activity
//  - a non-participant gets "expense not found"
//  - a voided expense cannot be edited
//  - an itemized expense edits metadata only — amount/splits are owned by
//    the itemization and must not move
//  - friend expenses edit through the same action (exact amounts)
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
  friendRequestEmailHtml: (inviter: string, link: string) => link,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => link,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("expense editing (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const groupIds: string[] = [];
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

  async function makeUser(label: string) {
    const email = `edit-${label}-${suffix}@example.com`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    const user = await prisma.user.create({
      data: { name: `Edit ${label}`, email, passwordHash, emailVerifiedAt: new Date() },
    });
    return user;
  }

  async function befriend(aId: string, bId: string) {
    const [a, b] = [aId, bId].sort();
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED" } });
  }

  async function signInAs(userId: string) {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({
      data: { userId, tokenHash: authUtils.hashToken(token), expiresAt: authUtils.sessionExpiry() },
    });
    jar.set("session", token);
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
  }, 60000);

  afterAll(async () => {
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } }).catch(() => {});
    await prisma.expense.deleteMany({ where: { paidById: { in: await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } }).then((u: { id: string }[]) => u.map((x) => x.id)) } } }).catch(() => {});
    await prisma.friendship.deleteMany({ where: { OR: [{ userA: { email: { in: emails } } }, { userB: { email: { in: emails } } }] } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("group expense: participant cannot change amount; payer edits and splits recompute", async () => {
    const a = await makeUser("ga");
    const b = await makeUser("gb");
    const group = await prisma.group.create({ data: { name: `Edit Group ${suffix}` } });
    groupIds.push(group.id);
    await prisma.groupMember.createMany({ data: [
      { userId: a.id, groupId: group.id, status: "MEMBER" },
      { userId: b.id, groupId: group.id, status: "MEMBER" },
    ] });
    await signInAs(a.id);
    await redirectOf(actions.addGroupExpenseForm(form({
      groupId: group.id, description: "Dinner", amount: "60.00", currency: "USD",
      paidById: a.id, mode: "equal", participantIds: [a.id, b.id],
    })));
    const expense = await prisma.expense.findFirst({ where: { groupId: group.id } });
    expect(expense.amountInCents).toBe(6000);

    await signInAs(b.id); // the OTHER participant tries to change money
    const refused = await redirectOf(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Dinner + tip", amount: "90.00", currency: "USD",
      category: "Food", date: "2026-12-01", notes: "", paidById: a.id, mode: "equal",
      participantIds: [a.id, b.id],
    })));
    expect(refused).toContain("expense_payer_only");
    expect((await prisma.expense.findUnique({ where: { id: expense.id } })).amountInCents).toBe(6000);

    await signInAs(a.id); // payer edits amount + description
    const target = await redirectOf(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Dinner + tip", amount: "90.00", currency: "USD",
      category: "Food", date: "2026-12-01", notes: "", paidById: a.id, mode: "equal",
      participantIds: [a.id, b.id],
    })));
    expect(target).toContain(`/groups/${group.id}`);
    const after = await prisma.expense.findUnique({ where: { id: expense.id }, include: { splits: true } });
    expect(after.description).toBe("Dinner + tip");
    expect(after.amountInCents).toBe(9000);
    expect(after.splits.map((s: { amountOwedInCents: number }) => s.amountOwedInCents).sort()).toEqual([4500, 4500]);
    const act = await prisma.activity.findFirst({ where: { groupId: group.id, type: "expense_edited" } });
    expect(act).toBeTruthy();
  }, 30000);

  it("a non-participant cannot edit (expense not found)", async () => {
    const a = await makeUser("na");
    const b = await makeUser("nb");
    const outsider = await makeUser("nc");
    const group = await prisma.group.create({ data: { name: `Edit Group 2 ${suffix}` } });
    groupIds.push(group.id);
    await prisma.groupMember.createMany({ data: [
      { userId: a.id, groupId: group.id, status: "MEMBER" },
      { userId: b.id, groupId: group.id, status: "MEMBER" },
    ] });
    await signInAs(a.id);
    await redirectOf(actions.addGroupExpenseForm(form({
      groupId: group.id, description: "Taxi", amount: "20.00", currency: "USD",
      paidById: a.id, mode: "equal", participantIds: [a.id, b.id],
    })));
    const expense = await prisma.expense.findFirst({ where: { groupId: group.id } });
    await signInAs(outsider.id);
    await expect(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Hacked", amount: "1.00", currency: "USD",
      paidById: a.id, mode: "equal", participantIds: [a.id],
    }))).rejects.toThrow("expense not found");
    expect((await prisma.expense.findUnique({ where: { id: expense.id } })).description).toBe("Taxi");
  }, 30000);

  it("a voided expense cannot be edited; an itemized expense keeps its amount and splits", async () => {
    const a = await makeUser("va");
    const b = await makeUser("vb");
    await befriend(a.id, b.id);
    await signInAs(a.id);
    await redirectOf(actions.addExpenseForm(form({
      context: "friends", description: "Groceries", amount: "40.00", currency: "USD",
      paidById: a.id, participantIds: [a.id, b.id],
    })));
    const expense = await prisma.expense.findFirst({ where: { paidById: a.id, description: "Groceries" }, include: { splits: true } });
    expect(expense).toBeTruthy();

    // Itemize it: amount/splits become itemization-owned.
    await redirectOf(actions.addItemForm(form({ expenseId: expense.id, description: "Milk", amount: "10.00" })));
    const target = await redirectOf(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Groceries (weekly)", amount: "99.00", currency: "USD",
      category: "Food", date: "2026-12-02", notes: "note", paidById: b.id, mode: "equal",
      participantIds: [a.id, b.id],
    })));
    expect(target).toContain("/dashboard");
    const afterItems = await prisma.expense.findUnique({ where: { id: expense.id }, include: { splits: true } });
    expect(afterItems.description).toBe("Groceries (weekly)");
    expect(afterItems.amountInCents).toBe(4000); // unchanged
    expect(afterItems.paidById).toBe(a.id); // unchanged
    expect(afterItems.splits.length).toBe(expense.splits.length);

    // Void it, then editing must refuse.
    await redirectOf(actions.deleteExpenseForm(form({ expenseId: expense.id })));
    await expect(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Nope", amount: "5.00", currency: "USD",
      paidById: a.id, mode: "equal", participantIds: [a.id, b.id],
    }))).rejects.toThrow("deleted");
  }, 30000);

  it("friend expense: exact-amount edit rewrites the splits", async () => {
    const a = await makeUser("fa");
    const b = await makeUser("fb");
    await befriend(a.id, b.id);
    await signInAs(a.id);
    await redirectOf(actions.addExpenseForm(form({
      context: "friends", description: "Concert", amount: "50.00", currency: "USD",
      paidById: a.id, participantIds: [a.id, b.id],
    })));
    const expense = await prisma.expense.findFirst({ where: { paidById: a.id, description: "Concert" } });
    await redirectOf(actions.editExpenseForm(form({
      expenseId: expense.id, description: "Concert", amount: "50.00", currency: "USD",
      category: "Fun", date: "2026-12-03", notes: "", paidById: a.id, mode: "exact",
      participantIds: [a.id, b.id], [`exact_${a.id}`]: "20.00", [`exact_${b.id}`]: "30.00",
    })));
    const after = await prisma.expense.findUnique({ where: { id: expense.id }, include: { splits: true } });
    const byUser = new Map(after.splits.map((s: { userId: string; amountOwedInCents: number }) => [s.userId, s.amountOwedInCents]));
    expect(byUser.get(a.id)).toBe(2000);
    expect(byUser.get(b.id)).toBe(3000);
  }, 30000);
});
