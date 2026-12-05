import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Admin foundations: (1) only isAdmin, non-suspended users pass the admin
// gate; (2) auditAdminAction writes a complete AdminAuditLog row; (3) a
// suspended account with a CORRECT password is stopped at login with the
// honest account_suspended error — no session, no device challenge, and
// the attempt is not recorded as a success.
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

run("admin foundations (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authActions: any, authUtils: any, adminLib: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const userIds: string[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return ""; } catch (e) { return (e as Error).message; }
  };

  async function makeUser(label: string, flags: Record<string, boolean> = {}) {
    const email = `admin-${label}-${suffix}@example.com`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    const user = await prisma.user.create({
      data: { name: `Admin Test ${label}`, email, passwordHash, emailVerifiedAt: new Date(), ...flags },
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
    authActions = await import("../app/auth-actions");
    authUtils = await import("../lib/auth-utils");
    adminLib = await import("../lib/admin");
  }, 60000);

  afterAll(async () => {
    await prisma.adminAuditLog.deleteMany({ where: { adminId: { in: userIds } } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("getAdminUser: admin passes; plain user and suspended admin do not", async () => {
    const plain = await makeUser("plain");
    const admin = await makeUser("boss", { isAdmin: true });
    const suspendedAdmin = await makeUser("badboss", { isAdmin: true, isSuspended: true });

    await signInAs(plain.id);
    expect(await adminLib.getAdminUser()).toBeNull();

    await signInAs(admin.id);
    const gate = await adminLib.getAdminUser();
    expect(gate?.id).toBe(admin.id);

    await signInAs(suspendedAdmin.id);
    expect(await adminLib.getAdminUser()).toBeNull();

    jar.clear();
    expect(await adminLib.getAdminUser()).toBeNull();
  }, 30000);

  it("requireAdmin throws NEXT_NOT_FOUND for a non-admin", async () => {
    const plain = await makeUser("gate");
    await signInAs(plain.id);
    await expect(adminLib.requireAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  }, 30000);

  it("auditAdminAction writes a complete row", async () => {
    const admin = await makeUser("auditor", { isAdmin: true });
    await adminLib.auditAdminAction(admin, "user.suspend", "user", "target-123", { reason: "test" });
    const row = await prisma.adminAuditLog.findFirst({ where: { adminId: admin.id, action: "user.suspend" } });
    expect(row).toBeTruthy();
    expect(row.targetType).toBe("user");
    expect(row.targetId).toBe("target-123");
    expect(row.details).toMatchObject({ reason: "test" });
    expect(row.ip).toBe("198.51.100.50");
  }, 30000);

  it("suspended user with the correct password: account_suspended, no session, no challenge, no success record", async () => {
    const user = await makeUser("suspended", { isSuspended: true });
    jar.clear();
    const target = await redirectOf(authActions.loginAction(form({ email: user.email, password: "correct-pass-123" })));
    expect(target).toContain("error=account_suspended");
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.loginChallenge.count({ where: { userId: user.id } })).toBe(0);
    const successes = await prisma.loginAttempt.count({ where: { email: user.email, kind: "login", succeeded: true } });
    expect(successes).toBe(0);
  }, 30000);

  it("suspended user with a WRONG password still gets the generic error (no oracle)", async () => {
    const user = await makeUser("suspended2", { isSuspended: true });
    jar.clear();
    const target = await redirectOf(authActions.loginAction(form({ email: user.email, password: "wrong-pass-999" })));
    expect(target).toContain("error=invalid_credentials");
    expect(target).not.toContain("account_suspended");
  }, 30000);
});
