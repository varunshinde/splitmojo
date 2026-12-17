import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Mobile API v1 contract tests. Pure shape tests always run; the
// DB-backed flow tests follow the suite convention (real test
// database, mail mocked, skipped when DATABASE_URL is absent).
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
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
}));

import { bearerToken, buildBootstrap, loginBodySchema } from "../lib/api-v1";

describe("api v1 helpers (pure)", () => {
  it("parses only Bearer authorization headers", () => {
    const h = (v: string | null) => ({ get: () => v });
    expect(bearerToken(h("Bearer abc123"))).toBe("abc123");
    expect(bearerToken(h("bearer abc123"))).toBe("abc123");
    expect(bearerToken(h("Basic abc123"))).toBeNull();
    expect(bearerToken(h(null))).toBeNull();
    expect(bearerToken(h(""))).toBeNull();
  });

  it("validates the login body shape", () => {
    expect(loginBodySchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
    expect(loginBodySchema.safeParse({ email: "a@b.co" }).success).toBe(false);
    expect(loginBodySchema.safeParse({ password: "x" }).success).toBe(false);
    expect(loginBodySchema.safeParse("nope").success).toBe(false);
  });

  it("bootstrap totals reconcile with balances and friend nets", () => {
    const me = {
      id: "me", name: "Me", email: "me@example.com", defaultCurrency: "USD",
      isPro: false, emailVerifiedAt: new Date(), createdAt: new Date(),
    };
    const friend = { id: "fr", name: "Friend", email: "fr@example.com", isPlaceholder: false };
    const other = { id: "ot", name: "Other", email: "ot@example.com", isPlaceholder: true };
    // I paid 100.00 split evenly with Friend; Other paid 30.00, my
    // share 10.00. Friend then settled 5.00 back to me (confirmed).
    const payload = buildBootstrap({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      me: me as any,
      expensesRaw: [
        {
          paidById: "me", paidBy: { ...me, isPlaceholder: false }, currency: "USD", voidedAt: null,
          splits: [
            { userId: "me", amountOwedInCents: 5000, user: { ...me, isPlaceholder: false } },
            { userId: "fr", amountOwedInCents: 5000, user: friend },
          ],
        },
        {
          paidById: "ot", paidBy: other, currency: "USD", voidedAt: null,
          splits: [
            { userId: "ot", amountOwedInCents: 2000, user: other },
            { userId: "me", amountOwedInCents: 1000, user: { ...me, isPlaceholder: false } },
          ],
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ] as any,
      settlementsRaw: [
        {
          fromUserId: "fr", toUserId: "me", amountInCents: 500, currency: "USD", status: "CONFIRMED",
          fromUser: friend, toUser: { ...me, isPlaceholder: false },
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ] as any,
      groups: [],
      invitations: [],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      friendRequests: { incoming: [other], outgoing: [] } as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      friends: [friend] as any,
    });
    expect(payload.currency).toBe("USD");
    expect(payload.totals).toEqual({ netCents: 3500, youOweCents: 1000, youAreOwedCents: 4500 });
    expect(payload.balances.reduce((a, b) => a + b.netCents, 0)).toBe(payload.totals.netCents);
    expect(payload.friends).toEqual([{ ...friend, netCents: 4500 }]);
    expect(payload.pending.friendRequestsIncoming).toEqual([other]);
    expect(payload.needsAttention[0]).toMatchObject({ userId: "fr", direction: "they_pay" });
    expect(payload.needsAttention[1]).toMatchObject({ userId: "ot", direction: "you_pay" });
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("mobile api v1 flow (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, login: any, logout: any, meRoute: any, bootstrapRoute: any, mail: any, authUtils: any, device: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "mobile-pass-123";
  const ipBase = 10 + Math.floor(Math.random() * 180);
  let ipSeq = 0;
  const nextIp = () => `203.0.113.${ipBase + (ipSeq++ % 40)}`;
  const ids: string[] = [];
  let meId = "", friendId = "", otherId = "", groupId = "";
  const email = `mobile-${suffix}@example.com`;

  const req = (path: string, init: { method?: string; body?: unknown; token?: string; ip?: string } = {}) =>
    new Request(`http://localhost${path}`, {
      method: init.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": init.ip ?? nextIp(),
        "user-agent": "SplitMojo test",
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    login = (await import("../app/api/v1/auth/login/route")).POST;
    logout = (await import("../app/api/v1/auth/logout/route")).POST;
    meRoute = (await import("../app/api/v1/me/route")).GET;
    bootstrapRoute = (await import("../app/api/v1/bootstrap/route")).GET;
    mail = await import("../lib/mail");
    authUtils = await import("../lib/auth-utils");
    device = await import("../lib/device");
    const hash = await authUtils.hashPassword(password);
    const me = await prisma.user.create({ data: { name: "Mobile Me", email, passwordHash: hash, emailVerifiedAt: new Date() } });
    const friend = await prisma.user.create({
      data: { name: "Mobile Friend", email: `mobile-fr-${suffix}@example.com`, passwordHash: hash, emailVerifiedAt: new Date() },
    });
    const other = await prisma.user.create({
      data: { name: "Mobile Other", email: `mobile-ot-${suffix}@example.com`, passwordHash: hash, emailVerifiedAt: new Date() },
    });
    meId = me.id; friendId = friend.id; otherId = other.id;
    ids.push(meId, friendId, otherId);
    const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });
    await prisma.friendship.create({ data: { ...pair(meId, friendId), status: "ACCEPTED", requestedById: meId } });
    await prisma.friendship.create({ data: { ...pair(meId, otherId), status: "PENDING", requestedById: otherId } });
    const group = await prisma.group.create({ data: { name: "Mobile Group", baseCurrency: "USD" } });
    groupId = group.id;
    await prisma.groupMember.createMany({
      data: [
        { userId: meId, groupId, status: "MEMBER" },
        { userId: friendId, groupId, status: "MEMBER" },
      ],
    });
    const inviteGroup = await prisma.group.create({ data: { name: "Invite Group", baseCurrency: "USD" } });
    await prisma.groupMember.create({
      data: { userId: meId, groupId: inviteGroup.id, status: "INVITED", invitedById: otherId },
    });
    // Friend expense: I paid 100.00, friend owes 50.00.
    await prisma.expense.create({
      data: {
        description: "Dinner", amountInCents: 10000, currency: "USD", paidById: meId,
        splits: { create: [{ userId: meId, amountOwedInCents: 5000 }, { userId: friendId, amountOwedInCents: 5000 }] },
      },
    });
    // Group expense: I paid 20.00, friend owes 10.00 inside the group.
    await prisma.expense.create({
      data: {
        description: "Groceries", amountInCents: 2000, currency: "USD", paidById: meId, groupId,
        splits: { create: [{ userId: meId, amountOwedInCents: 1000 }, { userId: friendId, amountOwedInCents: 1000 }] },
      },
    });
    // Confirmed settlement: friend paid me 5.00.
    await prisma.settlement.create({
      data: { fromUserId: friendId, toUserId: meId, amountInCents: 500, currency: "USD", status: "CONFIRMED" },
    });
  }, 60000);

  afterAll(async () => {
    for (const id of ids) await prisma.user.delete({ where: { id } }).catch(() => {});
    await prisma.group.deleteMany({ where: { name: { in: ["Mobile Group", "Invite Group"] } } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("rejects a malformed body and wrong credentials generically", async () => {
    const bad = await login(req("/api/v1/auth/login", { method: "POST", body: { email } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("invalid_request");

    const wrong = await login(req("/api/v1/auth/login", { method: "POST", body: { email, password: "wrong-password" } }));
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toEqual({ code: "invalid_credentials", message: expect.any(String) });

    const unknown = await login(req("/api/v1/auth/login", {
      method: "POST", body: { email: `nobody-${suffix}@example.com`, password },
    }));
    expect(unknown.status).toBe(401);
    expect((await unknown.json()).error.code).toBe("invalid_credentials");
  }, 60000);

  it("untrusted device gets a challenge, never a token", async () => {
    mail.sendEmail.mockClear();
    const res = await login(req("/api/v1/auth/login", { method: "POST", body: { email, password } }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("device_challenge_required");
    expect(body.token).toBeUndefined();
    expect(body.challenge.id).toBeTruthy();
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    expect(await prisma.session.count({ where: { userId: meId } })).toBe(0);
  }, 60000);

  it("trusted device logs in; me, bootstrap, logout, expiry all hold", async () => {
    const deviceToken = device.generateDeviceToken();
    await prisma.trustedDevice.create({
      data: {
        userId: meId, tokenHash: device.hashDeviceToken(deviceToken), userAgent: "test",
        ipAddress: "203.0.113.1", city: "Denver", region: "CO", country: "US",
        expiresAt: device.deviceTrustExpiry(),
      },
    });
    const res = await login(req("/api/v1/auth/login", { method: "POST", body: { email, password, deviceToken } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.user).toMatchObject({ id: meId, email, defaultCurrency: "USD" });
    expect(body.user.passwordHash).toBeUndefined();
    // Only the hash is stored.
    const stored = await prisma.session.findFirst({ where: { userId: meId } });
    expect(stored.tokenHash).toBe(authUtils.hashToken(body.token));
    expect(stored.tokenHash).not.toBe(body.token);

    const meRes = await meRoute(req("/api/v1/me", { token: body.token }));
    expect(meRes.status).toBe(200);
    expect((await meRes.json()).user.id).toBe(meId);

    const bootRes = await bootstrapRoute(req("/api/v1/bootstrap", { token: body.token }));
    expect(bootRes.status).toBe(200);
    const boot = await bootRes.json();
    // Friend owes 50.00 + 10.00 (group) - 5.00 settled = 55.00.
    expect(boot.totals).toEqual({ netCents: 5500, youOweCents: 0, youAreOwedCents: 5500 });
    expect(boot.friends).toEqual([expect.objectContaining({ id: friendId, netCents: 5500 })]);
    expect(boot.balances.reduce((a: number, b: { netCents: number }) => a + b.netCents, 0)).toBe(boot.totals.netCents);
    expect(boot.groups).toEqual([expect.objectContaining({ id: groupId, netCents: 1000, memberCount: 2 })]);
    expect(boot.pending.friendRequestsIncoming).toEqual([expect.objectContaining({ id: otherId })]);
    expect(boot.pending.groupInvitations).toEqual([expect.objectContaining({ groupName: "Invite Group" })]);
    expect(boot.needsAttention[0]).toMatchObject({ userId: friendId, netCents: 5500, direction: "they_pay" });

    // No token / garbage token: one 401 shape.
    for (const init of [{}, { token: "garbage" }]) {
      const denied = await bootstrapRoute(req("/api/v1/bootstrap", init));
      expect(denied.status).toBe(401);
      expect((await denied.json()).error.code).toBe("unauthorized");
    }

    // Idle-expired session is rejected and deleted lazily.
    const staleToken = authUtils.generateSessionToken();
    await prisma.session.create({
      data: {
        tokenHash: authUtils.hashToken(staleToken), userId: meId,
        expiresAt: authUtils.sessionExpiry(),
        lastSeenAt: new Date(Date.now() - authUtils.SESSION_IDLE_MS - 1000),
      },
    });
    const stale = await meRoute(req("/api/v1/me", { token: staleToken }));
    expect(stale.status).toBe(401);
    expect(await prisma.session.count({ where: { tokenHash: authUtils.hashToken(staleToken) } })).toBe(0);

    // Logout kills exactly this session.
    const out = await logout(req("/api/v1/auth/logout", { method: "POST", token: body.token }));
    expect(out.status).toBe(200);
    const after = await meRoute(req("/api/v1/me", { token: body.token }));
    expect(after.status).toBe(401);
  }, 60000);

  it("unverified account is revealed only after the password verifies", async () => {
    const unverifiedEmail = `mobile-unv-${suffix}@example.com`;
    const u = await prisma.user.create({
      data: { name: "Unverified", email: unverifiedEmail, passwordHash: await authUtils.hashPassword(password) },
    });
    ids.push(u.id);
    const wrong = await login(req("/api/v1/auth/login", { method: "POST", body: { email: unverifiedEmail, password: "wrong-password" } }));
    expect(wrong.status).toBe(401);
    const right = await login(req("/api/v1/auth/login", { method: "POST", body: { email: unverifiedEmail, password } }));
    expect(right.status).toBe(403);
    expect((await right.json()).error.code).toBe("email_unverified");
  }, 60000);

  it("lockout: five failures block even the correct password from that IP", async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      const res = await login(req("/api/v1/auth/login", { method: "POST", ip, body: { email, password: "wrong-password" } }));
      expect(res.status).toBe(401);
    }
    const locked = await login(req("/api/v1/auth/login", { method: "POST", ip, body: { email, password } }));
    // #143: throttling is a distinct 429, not masked as bad credentials.
    expect(locked.status).toBe(429);
    expect((await locked.json()).error.code).toBe("too_many_attempts");
  }, 60000);
});
