import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Invite-email fix: friend/group invitations to people without an account
// used to be dead ends — a placeholder + pending request were created but
// the invitee was never emailed a way to join. Now the invitee gets a
// setup link; this suite proves the email, the token, and the claim arc.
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
  friendInviteEmailHtml: (inviter: string, link: string) => `friend-invite from ${inviter}: ${link}`,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => `group-invite from ${inviter} to ${group}: ${link}`,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("invite emails for account-less invitees (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authActions: any, authUtils: any, mail: any, tokens: any, emailTokens: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const createdEmails: string[] = [];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const swallow = async (p: Promise<unknown>) => { try { await p; } catch { /* redirect */ } };

  async function makeInviter(label: string) {
    const email = `inviter-${label}-${suffix}@example.com`;
    createdEmails.push(email);
    const passwordHash = await authUtils.hashPassword("inviter-pass-123");
    const user = await prisma.user.create({ data: { name: `Inviter ${label}`, email, passwordHash, emailVerifiedAt: new Date() } });
    const raw = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(raw), userId: user.id, expiresAt: authUtils.sessionExpiry() } });
    return { user, raw };
  }
  const actAs = (raw: string) => { jar.clear(); jar.set("session", raw); };
  const sentTo = (email: string) => mail.sendEmail.mock.calls.filter((c: unknown[]) => (c[0] as { to: string }).to === email);

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authActions = await import("../app/auth-actions");
    authUtils = await import("../lib/auth-utils");
    mail = await import("../lib/mail");
    tokens = await import("../lib/tokens");
    emailTokens = await import("../lib/email-tokens");
  }, 60000);

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: createdEmails } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("friend invite to a new email emails a setup link, and the link claims the account", async () => {
    const { user: inviter, raw } = await makeInviter("a");
    const friendEmail = `newfriend-${suffix}@example.com`;
    createdEmails.push(friendEmail);
    actAs(raw);
    mail.sendEmail.mockClear();
    await swallow(actions.addFriendForm(form({ email: friendEmail })));

    const friend = await prisma.user.findUnique({ where: { email: friendEmail } });
    expect(friend?.isPlaceholder).toBe(true);
    const pair = [inviter.id, friend.id].sort();
    const friendship = await prisma.friendship.findUnique({ where: { userAId_userBId: { userAId: pair[0], userBId: pair[1] } } });
    expect(friendship?.status).toBe("PENDING");

    const calls = sentTo(friendEmail);
    expect(calls.length).toBe(1);
    expect(calls[0][0].subject).toContain("invited you to SplitMojo");
    const linkMatch = String(calls[0][0].html).match(/verify-email\?token=([A-Za-z0-9_-]+)/);
    expect(linkMatch).toBeTruthy();
    const rawToken = linkMatch![1];
    const stored = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(rawToken) } });
    expect(stored?.userId).toBe(friend.id);
    expect(tokens.tokenState(stored)).toBe("valid");

    // The full arc: the invitee sets a password and the placeholder is claimed.
    jar.clear();
    await swallow(authActions.completeSignupAction(form({ token: rawToken, name: "New Friend", password: "friend-pass-123" })));
    const claimed = await prisma.user.findUnique({ where: { email: friendEmail } });
    expect(claimed?.isPlaceholder).toBe(false);
    expect(claimed?.emailVerifiedAt).toBeTruthy();
    expect(claimed?.passwordHash).toBeTruthy();
    const usedToken = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(rawToken) } });
    expect(tokens.tokenState(usedToken)).toBe("used");
  }, 30000);

  it("re-inviting the same email does not send a second email", async () => {
    const { raw } = await makeInviter("b");
    const friendEmail = `refriend-${suffix}@example.com`;
    createdEmails.push(friendEmail);
    actAs(raw);
    mail.sendEmail.mockClear();
    await swallow(actions.addFriendForm(form({ email: friendEmail })));
    expect(sentTo(friendEmail).length).toBe(1);
    await swallow(actions.addFriendForm(form({ email: friendEmail })));
    expect(sentTo(friendEmail).length).toBe(1);
  }, 30000);

  it("friend invite to a registered user sends no email", async () => {
    const { raw } = await makeInviter("c");
    const { user: registered } = await makeInviter("d");
    actAs(raw);
    mail.sendEmail.mockClear();
    await swallow(actions.addFriendForm(form({ email: registered.email })));
    expect(sentTo(registered.email).length).toBe(0);
  }, 30000);

  it("creating a group with a new invitee emails them a group setup link", async () => {
    const { raw } = await makeInviter("e");
    const guestEmail = `groupguest-${suffix}@example.com`;
    createdEmails.push(guestEmail);
    actAs(raw);
    mail.sendEmail.mockClear();
    await swallow(actions.createGroupForm(form({ name: `Trip ${suffix}`, type: "trip", baseCurrency: "USD", inviteEmails: guestEmail })));
    const calls = sentTo(guestEmail);
    expect(calls.length).toBe(1);
    expect(calls[0][0].subject).toContain("invited you to the group");
    expect(String(calls[0][0].html)).toContain("verify-email?token=");
    const guest = await prisma.user.findUnique({ where: { email: guestEmail } });
    const membership = await prisma.groupMember.findFirst({ where: { userId: guest.id } });
    expect(membership?.status).toBe("INVITED");
  }, 30000);

  it("issuing a new setup token invalidates the previous one (single live link)", async () => {
    const { user } = await makeInviter("f");
    const raw1 = await emailTokens.issueVerificationToken(user.id);
    const raw2 = await emailTokens.issueVerificationToken(user.id);
    const t1 = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(raw1) } });
    const t2 = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: authUtils.hashToken(raw2) } });
    expect(tokens.tokenState(t1)).toBe("used");
    expect(tokens.tokenState(t2)).toBe("valid");
  }, 30000);
});
