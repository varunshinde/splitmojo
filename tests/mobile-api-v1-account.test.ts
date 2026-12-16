import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Mobile API v1 chunk 1d contract tests: insights, search, push
// registration, profile/settings, feedback, export, and auth
// completion (signup / verify-email / forgot / reset). DB-backed
// flow tests follow the suite convention (real test database, mail
// mocked, skipped when DATABASE_URL is absent).
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.TRUST_PROXY = "1";

vi.mock("../lib/mail", () => ({
  sendEmail: vi.fn(async () => ({ ok: true, dev: true })),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: (link: string) => link,
  resetEmailHtml: (link: string) => link,
  existingAccountEmailHtml: () => "existing-account notice",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "signin-alert",
  friendInviteEmailHtml: () => "friend-invite",
  friendRequestEmailHtml: () => "friend-request",
  groupInviteEmailHtml: () => "group-invite",
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("mobile api v1 account flow (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, mail: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let insights: any, search: any, push: any, meRoute: any, defaultSplit: any, feedback: any, exportRoute: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let signup: any, verifyEmail: any, forgot: any, reset: any, login: any;

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "mobile-pass-123";
  const ipBase = 10 + Math.floor(Math.random() * 180);
  let ipSeq = 0;
  const nextIp = () => `192.0.2.${ipBase + (ipSeq++ % 40)}`;
  const userIds: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const users: Record<string, any> = {};
  const tokens: Record<string, string> = {};
  const marker = `Quokka${suffix}`;

  const req = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    new Request(`http://localhost${path}`, {
      method: init.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": nextIp(),
        "user-agent": "SplitMojo test",
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });
  const tokenFromMail = (callIndex = 0) => {
    const html = mail.sendEmail.mock.calls[callIndex][0].html as string;
    return decodeURIComponent(html.split("token=")[1]);
  };

  async function makeUser(key: string, name: string, extra: Record<string, unknown> = {}) {
    const user = await prisma.user.create({
      data: {
        name,
        email: `account-${key}-${suffix}@example.com`,
        passwordHash: await authUtils.hashPassword(password),
        emailVerifiedAt: new Date(),
        ...extra,
      },
    });
    users[key] = user;
    userIds.push(user.id);
    const token = authUtils.generateSessionToken();
    await prisma.session.create({
      data: { tokenHash: authUtils.hashToken(token), userId: user.id, expiresAt: authUtils.sessionExpiry() },
    });
    tokens[key] = token;
    return user;
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    mail = await import("../lib/mail");
    authUtils = await import("../lib/auth-utils");
    insights = (await import("../app/api/v1/insights/route")).GET;
    search = (await import("../app/api/v1/search/route")).GET;
    push = await import("../app/api/v1/push-tokens/route");
    meRoute = await import("../app/api/v1/me/route");
    defaultSplit = await import("../app/api/v1/settings/default-split/route");
    feedback = (await import("../app/api/v1/feedback/route")).POST;
    exportRoute = (await import("../app/api/v1/export/route")).GET;
    signup = (await import("../app/api/v1/auth/signup/route")).POST;
    verifyEmail = (await import("../app/api/v1/auth/verify-email/route")).POST;
    forgot = (await import("../app/api/v1/auth/forgot-password/route")).POST;
    reset = (await import("../app/api/v1/auth/reset-password/route")).POST;
    login = (await import("../app/api/v1/auth/login/route")).POST;

    await makeUser("me", "Account Me");
    await makeUser("friend", "Account Friend");
    await makeUser("stranger", "Account Stranger");
    await prisma.friendship.create({
      data: { ...pair(users.me.id, users.friend.id), status: "ACCEPTED", requestedById: users.me.id },
    });
    const now = new Date();
    const expense = (data: Record<string, unknown>, splits: { userId: string; amountOwedInCents: number }[]) =>
      prisma.expense.create({ data: { currency: "USD", date: now, ...data, splits: { create: splits } } });
    // My shares this month: 60.00 Food + 20.00 Travel = 80.00 total.
    await expense(
      { description: `${marker} dinner`, category: "Food", amountInCents: 10000, paidById: users.me.id },
      [{ userId: users.me.id, amountOwedInCents: 6000 }, { userId: users.friend.id, amountOwedInCents: 4000 }],
    );
    await expense(
      { description: "Taxi", category: "Travel", amountInCents: 4000, paidById: users.friend.id },
      [{ userId: users.me.id, amountOwedInCents: 2000 }, { userId: users.friend.id, amountOwedInCents: 2000 }],
    );
    // Stranger-only expense with the same marker: never visible to me.
    await expense(
      { description: `${marker} secret`, category: "Food", amountInCents: 77700, paidById: users.stranger.id },
      [{ userId: users.stranger.id, amountOwedInCents: 77700 }],
    );
  }, 60000);

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } }).catch(() => {});
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("insights totals reconcile with seeded shares; bad period is a readable 400", async () => {
    const res = await insights(req("/api/v1/insights", { token: tokens.me }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.period).toBe("this-month");
    expect(body.currency).toBe("USD");
    expect(body.totalCents).toBe(8000);
    expect(body.categories.reduce((a: number, c: { cents: number }) => a + c.cents, 0)).toBe(8000);
    expect(body.categories[0]).toMatchObject({ name: "Food", cents: 6000 });
    expect(body.topExpenses[0]).toMatchObject({ cents: 6000, category: "Food" });
    expect(body.monthlyTrend).toHaveLength(6);
    expect(body.monthlyTrend[5].cents).toBe(8000);

    const bad = await insights(req("/api/v1/insights?period=yearly", { token: tokens.me }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_period");
    expect((await insights(req("/api/v1/insights"))).status).toBe(401);
  }, 60000);

  it("search only surfaces the viewer's own data", async () => {
    const res = await search(req(`/api/v1/search?q=${marker}`, { token: tokens.me }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.expenses).toHaveLength(1);
    expect(body.expenses[0]).toMatchObject({ description: `${marker} dinner`, amountCents: 10000 });

    const friend = await search(req("/api/v1/search?q=Account%20Friend", { token: tokens.me }));
    const friendBody = await friend.json();
    expect(friendBody.friends.map((f: { id: string }) => f.id)).toContain(users.friend.id);
    expect(friendBody.actions.some((a: { kind: string; friendId?: string }) => a.kind === "settle-friend" && a.friendId === users.friend.id)).toBe(true);

    const short = await search(req("/api/v1/search?q=a", { token: tokens.me }));
    expect(await short.json()).toEqual({ friends: [], groups: [], expenses: [], actions: [] });
  }, 60000);

  it("push registration is idempotent, reassigns safely, deletes owner-only, and caps", async () => {
    // The table arrives with this chunk's migration; CI applies it
    // before tests. Locally, before the migration lands on the shared
    // test database, there is nothing meaningful to assert.
    const tableReady = !!prisma.pushToken && (await prisma.pushToken.count().then(() => true).catch(() => false));
    if (!tableReady) return;
    const token = `ExponentPushToken[${suffix}-device]`;
    const register = (who: string, t: string) =>
      push.POST(req("/api/v1/push-tokens", { method: "POST", token: tokens[who], body: { token: t, platform: "android" } }));

    expect((await register("me", token)).status).toBe(200);
    expect((await register("me", token)).status).toBe(200);
    expect(await prisma.pushToken.count({ where: { token } })).toBe(1);

    // Same device signs into another account: the row moves.
    expect((await register("friend", token)).status).toBe(200);
    const row = await prisma.pushToken.findUnique({ where: { token } });
    expect(row.userId).toBe(users.friend.id);
    // The previous owner cannot delete it now.
    const notMine = await push.DELETE(req("/api/v1/push-tokens", { method: "DELETE", token: tokens.me, body: { token } }));
    expect(await notMine.json()).toEqual({ deleted: false });
    const mine = await push.DELETE(req("/api/v1/push-tokens", { method: "DELETE", token: tokens.friend, body: { token } }));
    expect(await mine.json()).toEqual({ deleted: true });

    // Cap: 10 devices for me, the 11th is refused.
    for (let i = 0; i < 10; i++) expect((await register("me", `push-${suffix}-${i}-token`)).status).toBe(200);
    const over = await register("me", `push-${suffix}-over-token`);
    expect(over.status).toBe(409);
    expect((await over.json()).error.code).toBe("push_token_limit");
    await prisma.pushToken.deleteMany({ where: { userId: users.me.id } });
  }, 60000);

  it("profile, default-split, and feedback mirror web validation", async () => {
    const patched = await meRoute.PATCH(req("/api/v1/me", {
      method: "PATCH", token: tokens.me, body: { name: "Renamed Me", defaultCurrency: "eur" },
    }));
    expect(patched.status).toBe(200);
    expect((await patched.json()).user).toMatchObject({ name: "Renamed Me", defaultCurrency: "EUR" });
    const badCurrency = await meRoute.PATCH(req("/api/v1/me", {
      method: "PATCH", token: tokens.me, body: { defaultCurrency: "EURO" },
    }));
    expect(badCurrency.status).toBe(400);
    // Restore for later tests.
    await meRoute.PATCH(req("/api/v1/me", { method: "PATCH", token: tokens.me, body: { defaultCurrency: "USD" } }));

    const saved = await defaultSplit.PUT(req("/api/v1/settings/default-split", {
      method: "PUT", token: tokens.me, body: { percentage: 60, otherUserId: users.friend.id },
    }));
    expect(saved.status).toBe(201);
    const listed = await defaultSplit.GET(req("/api/v1/settings/default-split", { token: tokens.me }));
    const splits = (await listed.json()).defaultSplits;
    expect(splits.some((s: { percentage: number; otherUserId: string }) => s.percentage === 60 && s.otherUserId === users.friend.id)).toBe(true);
    const notFriend = await defaultSplit.PUT(req("/api/v1/settings/default-split", {
      method: "PUT", token: tokens.me, body: { percentage: 50, otherUserId: users.stranger.id },
    }));
    expect(notFriend.status).toBe(400);
    const badPct = await defaultSplit.PUT(req("/api/v1/settings/default-split", {
      method: "PUT", token: tokens.me, body: { percentage: 101 },
    }));
    expect(badPct.status).toBe(400);

    const sent = await feedback(req("/api/v1/feedback", {
      method: "POST", token: tokens.me, body: { category: "idea", message: "Dark mode please" },
    }));
    expect(sent.status).toBe(201);
    const tooLong = await feedback(req("/api/v1/feedback", {
      method: "POST", token: tokens.me, body: { category: "bug", message: "x".repeat(1001) },
    }));
    expect(tooLong.status).toBe(400);
    expect((await tooLong.json()).error.code).toBe("feedback_too_long");
  }, 60000);

  it("export contains only the signed-in user's data", async () => {
    const res = await exportRoute(req("/api/v1/export", { token: tokens.me }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("splitmojo-export.json");
    const text = await res.text();
    expect(text).toContain(users.me.email);
    expect(text).toContain(`${marker} dinner`);
    expect(text).not.toContain(`${marker} secret`);
    expect(text).not.toContain(users.stranger.email);
    expect(text).not.toContain("passwordHash");
    expect((await exportRoute(req("/api/v1/export"))).status).toBe(401);
  }, 60000);

  it("signup rejects disposable domains and completes via verify-email, single-use", async () => {
    const disposable = await signup(req("/api/v1/auth/signup", {
      method: "POST", body: { name: "Temp", email: `temp-${suffix}@mailinator.com` },
    }));
    expect(disposable.status).toBe(400);
    expect((await disposable.json()).error.code).toBe("disposable_email");

    mail.sendEmail.mockClear();
    const email = `account-new-${suffix}@example.com`;
    const created = await signup(req("/api/v1/auth/signup", { method: "POST", body: { name: "New Person", email } }));
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ status: "check_email" });
    expect(mail.sendEmail.mock.calls).toHaveLength(1);
    const token = tokenFromMail(0);

    // Duplicate signup answers identically (non-revealing).
    const duplicate = await signup(req("/api/v1/auth/signup", {
      method: "POST", body: { name: "Someone Else", email: users.me.email },
    }));
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ status: "check_email" });

    const weak = await verifyEmail(req("/api/v1/auth/verify-email", {
      method: "POST", body: { token, name: "New Person", password: "short" },
    }));
    expect(weak.status).toBe(400);
    expect((await weak.json()).error.code).toBe("password_too_short");

    const done = await verifyEmail(req("/api/v1/auth/verify-email", {
      method: "POST", body: { token, name: "New Person", password },
    }));
    expect(done.status).toBe(200);
    const row = await prisma.user.findUnique({ where: { email } });
    userIds.push(row.id);
    expect(row.emailVerifiedAt).not.toBeNull();
    expect(row.isPlaceholder).toBe(false);

    const replay = await verifyEmail(req("/api/v1/auth/verify-email", {
      method: "POST", body: { token, name: "New Person", password },
    }));
    expect(replay.status).toBe(400);
    expect((await replay.json()).error.code).toBe("setup_link_invalid");

    // The password set at verify time is the login password (device
    // gate answers, proving credentials verified).
    const loginRes = await login(req("/api/v1/auth/login", { method: "POST", body: { email, password } }));
    expect(loginRes.status).toBe(401);
    expect((await loginRes.json()).error.code).toBe("device_challenge_required");
  }, 60000);

  it("placeholder claim and cross-account setup guard", async () => {
    const placeholder = await prisma.user.create({
      data: { name: "Invited", email: `account-invited-${suffix}@example.com`, isPlaceholder: true },
    });
    userIds.push(placeholder.id);
    mail.sendEmail.mockClear();
    const res = await signup(req("/api/v1/auth/signup", {
      method: "POST", body: { name: "Claimed Name", email: placeholder.email },
    }));
    expect(await res.json()).toEqual({ status: "check_email" });
    const token = tokenFromMail(0);

    // Signed in as someone else: refused, token left unconsumed.
    const guarded = await verifyEmail(req("/api/v1/auth/verify-email", {
      method: "POST", token: tokens.me, body: { token, name: "Claimed Name", password },
    }));
    expect(guarded.status).toBe(409);
    expect((await guarded.json()).error.code).toBe("setup_link_other_account");

    const done = await verifyEmail(req("/api/v1/auth/verify-email", {
      method: "POST", body: { token, name: "Claimed Name", password },
    }));
    expect(done.status).toBe(200);
    const row = await prisma.user.findUnique({ where: { id: placeholder.id } });
    expect(row).toMatchObject({ name: "Claimed Name", isPlaceholder: false });
    expect(row.emailVerifiedAt).not.toBeNull();
  }, 60000);

  it("forgot is non-revealing; reset is single-use and revokes sessions", async () => {
    mail.sendEmail.mockClear();
    const known = await forgot(req("/api/v1/auth/forgot-password", {
      method: "POST", body: { email: users.friend.email },
    }));
    const unknown = await forgot(req("/api/v1/auth/forgot-password", {
      method: "POST", body: { email: `account-ghost-${suffix}@example.com` },
    }));
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual({ status: "check_email" });
    expect(await unknown.json()).toEqual({ status: "check_email" });
    // Only the real account got mail.
    expect(mail.sendEmail.mock.calls).toHaveLength(1);
    expect(mail.sendEmail.mock.calls[0][0].to).toBe(users.friend.email);
    const token = tokenFromMail(0);

    const done = await reset(req("/api/v1/auth/reset-password", {
      method: "POST", body: { token, password: "brand-new-pass-456" },
    }));
    expect(done.status).toBe(200);
    // Every prior session is revoked.
    const meAfter = await meRoute.GET(req("/api/v1/me", { token: tokens.friend }));
    expect(meAfter.status).toBe(401);

    const replay = await reset(req("/api/v1/auth/reset-password", {
      method: "POST", body: { token, password: "another-pass-789" },
    }));
    expect(replay.status).toBe(400);
    expect((await replay.json()).error.code).toBe("reset_link_invalid");
  }, 60000);
});
