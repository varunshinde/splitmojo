import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Admin panel actions: every mutation requires an admin session, writes an
// audit row, refuses self-destructive operations on the acting admin, and
// the destructive ones (user delete, group delete) require typed
// confirmation. Non-admins get NEXT_NOT_FOUND from every action.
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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.50" }),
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

run("admin actions (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const userIds: string[] = [];
  const groupIds: string[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return ""; } catch (e) { return (e as Error).message; }
  };

  async function makeUser(label: string, flags: Record<string, boolean> = {}) {
    const email = `admact-${label}-${suffix}@example.com`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    const user = await prisma.user.create({
      data: { name: `Act Test ${label}`, email, passwordHash, emailVerifiedAt: new Date(), ...flags },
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

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/admin/actions");
    authUtils = await import("../lib/auth-utils");
  }, 60000);

  afterAll(async () => {
    await prisma.adminAuditLog.deleteMany({ where: { adminId: { in: userIds } } }).catch(() => {});
    await prisma.featureFlag.deleteMany({ where: { key: `testflag-${suffix}` } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("a non-admin session gets NEXT_NOT_FOUND from a mutation", async () => {
    const plain = await makeUser("plain");
    const target = await makeUser("target1");
    await signInAs(plain.id);
    await expect(actions.setProAction(form({ userId: target.id, enabled: "1" }))).rejects.toThrow("NEXT_NOT_FOUND");
    const after = await prisma.user.findUnique({ where: { id: target.id } });
    expect(after.isPro).toBe(false);
  }, 30000);

  it("setPro + suspend work and are audited; suspend kills sessions", async () => {
    const admin = await makeUser("boss", { isAdmin: true });
    const target = await makeUser("target2");
    await signInAs(target.id); // target has a live session of their own
    await signInAs(admin.id);

    const r1 = await redirectOf(actions.setProAction(form({ userId: target.id, enabled: "1" })));
    expect(r1).toContain("notice=");
    expect((await prisma.user.findUnique({ where: { id: target.id } })).isPro).toBe(true);

    const sessionsBefore = await prisma.session.count({ where: { userId: target.id } });
    expect(sessionsBefore).toBeGreaterThan(0);
    await redirectOf(actions.setSuspendedAction(form({ userId: target.id, suspended: "1" })));
    const after = await prisma.user.findUnique({ where: { id: target.id } });
    expect(after.isSuspended).toBe(true);
    expect(await prisma.session.count({ where: { userId: target.id } })).toBe(0);

    const audit = await prisma.adminAuditLog.findMany({ where: { adminId: admin.id }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(["user.pro.grant", "user.suspend"]));
  }, 30000);

  it("self-guards: an admin cannot suspend, demote, or delete themselves", async () => {
    const admin = await makeUser("selfguard", { isAdmin: true });
    await signInAs(admin.id);
    await redirectOf(actions.setSuspendedAction(form({ userId: admin.id, suspended: "1" })));
    await redirectOf(actions.setAdminAction(form({ userId: admin.id, isAdmin: "0" })));
    await redirectOf(actions.deleteUserAction(form({ userId: admin.id, confirmEmail: admin.email })));
    const after = await prisma.user.findUnique({ where: { id: admin.id } });
    expect(after.isSuspended).toBe(false);
    expect(after.isAdmin).toBe(true);
    expect(after.email).toBe(admin.email);
  }, 30000);

  it("deleteUser needs the exact email; then tombstones like self-deletion", async () => {
    const admin = await makeUser("deleter", { isAdmin: true });
    const target = await makeUser("victim");
    await signInAs(admin.id);

    await redirectOf(actions.deleteUserAction(form({ userId: target.id, confirmEmail: "wrong@example.com" })));
    expect((await prisma.user.findUnique({ where: { id: target.id } })).email).toBe(target.email);

    await redirectOf(actions.deleteUserAction(form({ userId: target.id, confirmEmail: target.email })));
    const tomb = await prisma.user.findUnique({ where: { id: target.id } });
    expect(tomb.name).toBe("Deleted user");
    expect(tomb.email).toBe(`deleted-${target.id}@deleted.splitmojo.invalid`);
    expect(tomb.passwordHash).toBeNull();
    const audit = await prisma.adminAuditLog.findFirst({ where: { adminId: admin.id, action: "user.delete", targetId: target.id } });
    expect(audit).toBeTruthy();
    expect(audit.details).toMatchObject({ email: target.email });
  }, 30000);

  it("group delete needs the exact name; member removal is audited", async () => {
    const admin = await makeUser("groupboss", { isAdmin: true });
    const member = await makeUser("member");
    const group = await prisma.group.create({ data: { name: `Test Group ${suffix}` } });
    groupIds.push(group.id);
    await prisma.groupMember.create({ data: { userId: member.id, groupId: group.id } });
    await signInAs(admin.id);

    await redirectOf(actions.removeGroupMemberAction(form({ groupId: group.id, userId: member.id })));
    expect(await prisma.groupMember.count({ where: { groupId: group.id } })).toBe(0);

    // Someone removed while still invited never joined, so what the group
    // recorded against them stays closed to them.
    const invited = await makeUser("invited");
    await prisma.groupMember.create({ data: { userId: invited.id, groupId: group.id, status: "INVITED" } });
    const expense = await prisma.expense.create({
      data: { groupId: group.id, description: "x", amountInCents: 100, paidById: member.id, splits: { create: { userId: invited.id, amountOwedInCents: 100 } } },
    });
    await redirectOf(actions.removeGroupMemberAction(form({ groupId: group.id, userId: invited.id })));
    const { getMyExpense } = await import("../lib/data");
    expect(await getMyExpense(invited.id, expense.id)).toBeNull();

    await redirectOf(actions.deleteGroupAction(form({ groupId: group.id, confirmName: "not the name" })));
    expect(await prisma.group.findUnique({ where: { id: group.id } })).toBeTruthy();

    await redirectOf(actions.deleteGroupAction(form({ groupId: group.id, confirmName: group.name })));
    expect(await prisma.group.findUnique({ where: { id: group.id } })).toBeNull();

    const audit = await prisma.adminAuditLog.findMany({ where: { adminId: admin.id } });
    expect(audit.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(["group.member.remove", "group.delete"]));
  }, 30000);

  it("feature flags: create, add user, remove user", async () => {
    const admin = await makeUser("flagboss", { isAdmin: true });
    const target = await makeUser("flagtarget");
    await signInAs(admin.id);
    const key = `testflag-${suffix}`;

    await redirectOf(actions.createFlagAction(form({ key })));
    await redirectOf(actions.flagAddUserAction(form({ key, email: target.email })));
    let flag = await prisma.featureFlag.findUnique({ where: { key } });
    expect(flag.enabledForUserIds).toContain(target.id);

    await redirectOf(actions.flagRemoveUserAction(form({ key, userId: target.id })));
    flag = await prisma.featureFlag.findUnique({ where: { key } });
    expect(flag.enabledForUserIds).not.toContain(target.id);

    await redirectOf(actions.deleteFlagAction(form({ key })));
    expect(await prisma.featureFlag.findUnique({ where: { key } })).toBeNull();
  }, 30000);
});
