import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Regression: when a CORRECT password was blocked by the device-code send
// cap (5/day), loginAction used to answer "invalid_credentials" — sending
// users chasing password resets for a problem that had nothing to do with
// their password. It now answers the honest "code_throttled" error. This
// branch is only reachable after the password verifies, so the honest
// message leaks nothing.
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

run("device-code send cap: honest error after a correct password (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authActions: any, authUtils: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return ""; } catch (e) { return (e as Error).message; }
  };

  async function makeUser(label: string, codesSent: number) {
    const email = `throttle-${label}-${suffix}@example.com`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    const user = await prisma.user.create({ data: { name: `Throttle ${label}`, email, passwordHash, emailVerifiedAt: new Date() } });
    if (codesSent > 0) {
      await prisma.loginAttempt.createMany({
        data: Array.from({ length: codesSent }, (_, i) => ({
          kind: "device_code", email, ip: "198.51.100.99", succeeded: true,
          createdAt: new Date(Date.now() - (i + 1) * 10 * 60 * 1000),
        })),
      });
    }
    return user;
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authActions = await import("../app/auth-actions");
    authUtils = await import("../lib/auth-utils");
  }, 60000);

  afterAll(async () => {
    await prisma.loginAttempt.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("at the cap (5 codes/day): correct password gets code_throttled, no challenge, no session", async () => {
    const user = await makeUser("cap", 5);
    jar.clear();
    const target = await redirectOf(authActions.loginAction(form({ email: user.email, password: "correct-pass-123" })));
    expect(target).toContain("error=code_throttled");
    expect(target).not.toContain("invalid_credentials");
    expect(await prisma.loginChallenge.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    // The password WAS recorded as accepted — the error is about the code, not the credentials.
    const last = await prisma.loginAttempt.findFirst({ where: { email: user.email, kind: "login" }, orderBy: { createdAt: "desc" } });
    expect(last?.succeeded).toBe(true);
  }, 30000);

  it("below the cap (4 codes/day): correct password proceeds to the code step", async () => {
    const user = await makeUser("under", 4);
    jar.clear();
    const target = await redirectOf(authActions.loginAction(form({ email: user.email, password: "correct-pass-123" })));
    expect(target).toContain("/verify-device");
    expect(await prisma.loginChallenge.count({ where: { userId: user.id } })).toBe(1);
  }, 30000);
});
