import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Setup-link session guard: an emailed setup link belongs to the token
// owner's account. Opening it while signed in as a DIFFERENT user used to
// render (and accept!) the password form inside the wrong session — an
// inviter testing the flow landed on the invitee's setup form framed as
// their own account. Now the POST refuses cross-account setup (token left
// unconsumed) and the page's way out is signOutForSetupAction: end the
// wrong session, return to the same link logged out.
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
  friendInviteEmailHtml: (inviter: string, link: string) => `friend-invite from ${inviter}: ${link}`,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => `group-invite from ${inviter} to ${group}: ${link}`,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("setup link opened in the wrong account's session (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authActions: any, authUtils: any, tokens: any, emailTokens: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const createdEmails: string[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; } catch (e) { return (e as Error).message; }
    return "";
  };

  async function makeSignedInUser(label: string) {
    const email = `guard-${label}-${suffix}@example.com`;
    createdEmails.push(email);
    const passwordHash = await authUtils.hashPassword("guard-pass-1234");
    const user = await prisma.user.create({ data: { name: `Guard ${label}`, email, passwordHash, emailVerifiedAt: new Date() } });
    const raw = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(raw), userId: user.id, expiresAt: authUtils.sessionExpiry() } });
    return { user, raw };
  }
  async function makePlaceholderWithToken(label: string) {
    const email = `invitee-${label}-${suffix}@example.com`;
    createdEmails.push(email);
    const user = await prisma.user.create({ data: { name: `Invitee ${label}`, email, isPlaceholder: true } });
    const rawToken = await emailTokens.issueVerificationToken(user.id);
    return { user, rawToken };
  }
  const actAs = (raw: string) => { jar.clear(); jar.set("session", raw); };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authActions = await import("../app/auth-actions");
    authUtils = await import("../lib/auth-utils");
    tokens = await import("../lib/tokens");
    emailTokens = await import("../lib/email-tokens");
  }, 60000);

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("a signed-in stranger's POST cannot set up the invitee's account", async () => {
    const { user: stranger, raw } = await makeSignedInUser("a");
    const { user: invitee, rawToken } = await makePlaceholderWithToken("a");
    actAs(raw);
    const target = await redirectOf(authActions.completeSignupAction(
      form({ token: rawToken, name: "Hijacked Name", password: "hijack-pass-123" }),
    ));
    expect(target).toContain(`/verify-email?token=${rawToken}`);
    // Nothing was set up: token unconsumed, placeholder untouched.
    const stored = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(rawToken) } });
    expect(tokens.tokenState(stored)).toBe("valid");
    const after = await prisma.user.findUnique({ where: { id: invitee.id } });
    expect(after?.isPlaceholder).toBe(true);
    expect(after?.passwordHash).toBeFalsy();
    expect(after?.name).toBe(invitee.name);
    // And the stranger's own session was not disturbed.
    const sessions = await prisma.session.count({ where: { userId: stranger.id } });
    expect(sessions).toBe(1);
  }, 30000);

  it("signOutForSetupAction ends the wrong session and returns to the link", async () => {
    const { user: stranger, raw } = await makeSignedInUser("b");
    const { rawToken } = await makePlaceholderWithToken("b");
    actAs(raw);
    const target = await redirectOf(authActions.signOutForSetupAction(form({ token: rawToken })));
    expect(target).toContain(`/verify-email?token=${rawToken}`);
    const sessions = await prisma.session.count({ where: { userId: stranger.id } });
    expect(sessions).toBe(0);
    // The link itself is untouched and still usable afterwards.
    const stored = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(rawToken) } });
    expect(tokens.tokenState(stored)).toBe("valid");
  }, 30000);
});
