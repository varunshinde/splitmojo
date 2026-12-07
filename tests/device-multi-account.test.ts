import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Multi-account device trust (DB, mail mocked): two accounts used from
// ONE browser must both stay trusted. The old single-slot device_token
// cookie made trust ping-pong — trusting account B overwrote account A's
// token, so A's next login on the same laptop demanded a fresh code
// (observed live: the owner claimed a second account, then his main
// account needed a code + re-trust minutes later). Also covered: a
// pre-fix bare-token cookie still works and is migrated on use.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.TRUST_PROXY = "1";

const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;
(globalThis as Record<string, unknown>).__testIp = `203.0.113.${Math.floor(Math.random() * 200) + 10}`;
(globalThis as Record<string, unknown>).__testUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
(globalThis as Record<string, unknown>).__testGeo = { city: "Denver", region: "CO", country: "US" };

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
  headers: async () => {
    const g = (globalThis as Record<string, unknown>).__testGeo as { city: string; region: string; country: string };
    return new Headers({
      "x-forwarded-for": String((globalThis as Record<string, unknown>).__testIp),
      "user-agent": String((globalThis as Record<string, unknown>).__testUa),
      "x-vercel-ip-city": g.city,
      "x-vercel-ip-country-region": g.region,
      "x-vercel-ip-country": g.country,
    });
  },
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
  friendInviteEmailHtml: (inviter: string, link: string) => `friend-invite from ${inviter}: ${link}`,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => `group-invite from ${inviter} to ${group}: ${link}`,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("two accounts, one browser: device trust no longer ping-pongs (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authActions: any, mail: any, authUtils: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "multi-pass-1234";
  const users: { id: string; email: string }[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const lastCode = (): string => {
    const calls = mail.sendEmail.mock.calls;
    return calls[calls.length - 1][0].html as string;
  };
  // Simulate "browser reopened / logged out": session cookie gone,
  // device_token cookie kept — exactly a real browser between logins.
  const freshBrowser = () => { jar.delete("session"); jar.delete("device_challenge"); };

  async function loginWithTrust(email: string) {
    freshBrowser();
    mail.sendEmail.mockClear();
    await expect(authActions.loginAction(form({ email, password }))).rejects.toThrow(/NEXT_REDIRECT \/verify-device/);
    const code = lastCode();
    expect(code).toMatch(/^\d{6}$/);
    await expect(authActions.verifyDeviceAction(form({ code, trust: "on" }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(jar.get("device_token")).toBeTruthy();
  }
  async function loginExpectingDirect(email: string) {
    freshBrowser();
    await expect(authActions.loginAction(form({ email, password }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    expect(jar.get("session")).toBeTruthy();
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authActions = await import("../app/auth-actions");
    mail = await import("../lib/mail");
    authUtils = await import("../lib/auth-utils");
    for (const label of ["a", "b"]) {
      const email = `multi-${label}-${suffix}@example.com`;
      const user = await prisma.user.create({
        data: { name: `Multi ${label}`, email, passwordHash: await authUtils.hashPassword(password), emailVerifiedAt: new Date() },
      });
      users.push({ id: user.id, email });
    }
  }, 60000);

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("trusting B does not evict A: both then log in with no code", async () => {
    jar.clear();
    await loginWithTrust(users[0].email);
    const afterA = jar.get("device_token") as string;
    expect(afterA).toContain(users[0].id);
    await loginWithTrust(users[1].email);
    const afterB = jar.get("device_token") as string;
    expect(afterB).toContain(users[0].id); // A's trust survived B's
    expect(afterB).toContain(users[1].id);
    // The regression itself: A again, same browser — straight in.
    await loginExpectingDirect(users[0].email);
    await loginExpectingDirect(users[1].email);
  }, 60000);

  it("a legacy bare-token cookie still logs its owner in and is migrated", async () => {
    // Recover A's raw token from the paired cookie and present it bare,
    // exactly as a browser would after the pre-fix build.
    const paired = jar.get("device_token") as string;
    const aPair = paired.split("~").find((p) => p.startsWith(`${users[0].id}.`));
    expect(aPair).toBeTruthy();
    const rawToken = aPair!.split(".")[1];
    jar.set("device_token", rawToken);
    await loginExpectingDirect(users[0].email);
    const migrated = jar.get("device_token") as string;
    expect(migrated).toContain(`${users[0].id}.`);
  }, 30000);
});
