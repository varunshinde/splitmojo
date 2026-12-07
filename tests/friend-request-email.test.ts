import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Friend-request emails: a request to an EXISTING account holder used to be
// silent (only the account-less setup invite was emailed). Now the holder
// gets a friend-request email, placeholders still get the setup invite, and
// the dashboard's getFriendRequests surfaces the request to the recipient
// only.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.TRUST_PROXY = "1";

const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;
(globalThis as Record<string, unknown>).__sentMail = [] as { to: string; subject: string; html: string }[];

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
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.61" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: vi.fn(async (msg: { to: string; subject: string; html: string }) => {
    ((globalThis as Record<string, unknown>).__sentMail as { to: string; subject: string; html: string }[]).push(msg);
    return { ok: true, dev: true };
  }),
  getAppUrl: () => "http://localhost:3000",
  escapeHtml: (s: string) => s,
  verificationEmailHtml: (link: string) => link,
  resetEmailHtml: (link: string) => link,
  existingAccountEmailHtml: () => "existing-account notice",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "signin-alert",
  friendInviteEmailHtml: (inviter: string, link: string) => `INVITE ${inviter} ${link}`,
  friendRequestEmailHtml: (inviter: string, link: string) => `REQUEST ${inviter} ${link}`,
  groupInviteEmailHtml: (inviter: string, group: string, link: string) => `GROUP ${inviter} ${group} ${link}`,
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("friend request email + dashboard surfacing (DB, mail captured)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any, dataLib: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const emails: string[] = [];
  const sent = (globalThis as Record<string, unknown>).__sentMail as { to: string; subject: string; html: string }[];
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return ""; } catch (e) { return (e as Error).message; }
  };

  async function makeUser(label: string) {
    const email = `freq-${label}-${suffix}@example.com`;
    emails.push(email);
    const passwordHash = await authUtils.hashPassword("correct-pass-123");
    return prisma.user.create({
      data: { name: `Freq ${label}`, email, passwordHash, emailVerifiedAt: new Date() },
    });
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
    dataLib = await import("../lib/data");
  }, 60000);

  afterAll(async () => {
    await prisma.friendship.deleteMany({ where: { OR: [{ userA: { email: { in: emails } } }, { userB: { email: { in: emails } } }] } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => {});
    // Placeholder created by the new-email test:
    await prisma.user.deleteMany({ where: { email: `freq-new-${suffix}@example.com` } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("existing account holder gets a friend-request email (not a setup invite)", async () => {
    const sender = await makeUser("sender");
    const holder = await makeUser("holder");
    sent.length = 0;
    await signInAs(sender.id);
    const target = await redirectOf(actions.addFriendForm(form({ email: holder.email })));
    expect(target).toContain("friend_request_sent");
    const toHolder = sent.filter((m) => m.to === holder.email);
    expect(toHolder.length).toBe(1);
    expect(toHolder[0].subject).toContain("friend request");
    expect(toHolder[0].html).toContain("REQUEST");
    expect(toHolder[0].html).toContain("/friends");
    expect(toHolder[0].html).not.toContain("verify-email");
    const f = await prisma.friendship.findFirst({
      where: { OR: [{ userAId: sender.id, userBId: holder.id }, { userAId: holder.id, userBId: sender.id }] },
    });
    expect(f?.status).toBe("PENDING");
    expect(f?.requestedById).toBe(sender.id);
  }, 30000);

  it("a brand-new email still gets the setup invite, not the request email", async () => {
    const sender = await makeUser("sender2");
    const newEmail = `freq-new-${suffix}@example.com`;
    sent.length = 0;
    await signInAs(sender.id);
    await redirectOf(actions.addFriendForm(form({ email: newEmail })));
    const toNew = sent.filter((m) => m.to === newEmail);
    expect(toNew.length).toBe(1);
    expect(toNew[0].html).toContain("INVITE");
    expect(toNew[0].html).toContain("verify-email");
  }, 30000);

  it("getFriendRequests surfaces the request to the recipient only", async () => {
    const sender = await makeUser("sender3");
    const holder = await makeUser("holder3");
    await signInAs(sender.id);
    await redirectOf(actions.addFriendForm(form({ email: holder.email })));
    const forHolder = await dataLib.getFriendRequests(holder.id);
    expect(forHolder.incoming.length).toBe(1);
    expect(forHolder.incoming[0].id).toBe(sender.id);
    const forSender = await dataLib.getFriendRequests(sender.id);
    expect(forSender.incoming.length).toBe(0);
    expect(forSender.outgoing.length).toBe(1);
  }, 30000);
});
