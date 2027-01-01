import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Mobile API v1 chunk 1b contract tests: device-code verification,
// friends, and groups. DB-backed flow tests follow the suite
// convention (real test database, mail mocked, skipped when
// DATABASE_URL is absent). Pure pagination/schema tests always run.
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

import { addFriendBodySchema, addMembersBodySchema, createGroupBodySchema, pageOf, parsePageParams } from "../lib/api-v1-social";

describe("api v1 social helpers (pure)", () => {
  it("validates friend/group bodies", () => {
    expect(addFriendBodySchema.safeParse({ email: "a@b.co" }).success).toBe(true);
    expect(addFriendBodySchema.safeParse({}).success).toBe(false);
    expect(createGroupBodySchema.safeParse({ name: "Trip" }).success).toBe(true);
    expect(createGroupBodySchema.safeParse({ name: "  " }).success).toBe(false);
    expect(createGroupBodySchema.safeParse({ name: "x".repeat(101) }).success).toBe(false);
    expect(addMembersBodySchema.safeParse({ emails: ["a@b.co"] }).success).toBe(true);
    expect(addMembersBodySchema.safeParse({ userIds: ["u1"] }).success).toBe(true);
    expect(addMembersBodySchema.safeParse({}).success).toBe(false);
  });

  it("cursor pagination walks a list exactly once and rejects bad input", () => {
    const rows = [1, 2, 3, 4, 5];
    const first = pageOf(rows, parsePageParams(new URL("http://x/?limit=2"))!);
    expect(first.items).toEqual([1, 2]);
    expect(first.total).toBe(5);
    const second = pageOf(rows, parsePageParams(new URL(`http://x/?limit=2&cursor=${first.nextCursor}`))!);
    expect(second.items).toEqual([3, 4]);
    const third = pageOf(rows, parsePageParams(new URL(`http://x/?limit=2&cursor=${second.nextCursor}`))!);
    expect(third.items).toEqual([5]);
    expect(third.nextCursor).toBeNull();
    expect(parsePageParams(new URL("http://x/?limit=0"))).toBeNull();
    expect(parsePageParams(new URL("http://x/?limit=101"))).toBeNull();
    expect(parsePageParams(new URL("http://x/?cursor=garbage!!"))).toBeNull();
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("mobile api v1 social flow (DB, mail mocked)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, mail: any, authUtils: any, device: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let login: any, verifyDevice: any, friendsRoute: any, friendRoute: any, groupsRoute: any, groupRoute: any, membersRoute: any;
  const friendActionRoute = async (action: string) => {
    switch (action) {
      case "accept": return (await import("../app/api/v1/friends/[id]/accept/route")).POST;
      case "decline": return (await import("../app/api/v1/friends/[id]/decline/route")).POST;
      case "cancel": return (await import("../app/api/v1/friends/[id]/cancel/route")).POST;
      case "remove": return (await import("../app/api/v1/friends/[id]/remove/route")).POST;
      default: return (await import("../app/api/v1/friends/[id]/block/route")).POST;
    }
  };
  const groupActionRoute = async (action: string) => {
    switch (action) {
      case "accept-invite": return (await import("../app/api/v1/groups/[id]/accept-invite/route")).POST;
      case "decline-invite": return (await import("../app/api/v1/groups/[id]/decline-invite/route")).POST;
      default: return (await import("../app/api/v1/groups/[id]/leave/route")).POST;
    }
  };

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "mobile-pass-123";
  const ipBase = 10 + Math.floor(Math.random() * 180);
  let ipSeq = 0;
  const nextIp = () => `198.51.100.${ipBase + (ipSeq++ % 40)}`;
  const userIds: string[] = [];
  const groupIds: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const users: Record<string, any> = {};
  const tokens: Record<string, string> = {};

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
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const pair = (a: string, b: string) => (a < b ? { userAId: a, userBId: b } : { userAId: b, userBId: a });

  async function makeUser(key: string, name: string) {
    const user = await prisma.user.create({
      data: {
        name,
        email: `social-${key}-${suffix}@example.com`,
        passwordHash: await authUtils.hashPassword(password),
        emailVerifiedAt: new Date(),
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
    device = await import("../lib/device");
    login = (await import("../app/api/v1/auth/login/route")).POST;
    verifyDevice = (await import("../app/api/v1/auth/verify-device/route")).POST;
    friendsRoute = await import("../app/api/v1/friends/route");
    friendRoute = await import("../app/api/v1/friends/[id]/route");
    groupsRoute = await import("../app/api/v1/groups/route");
    groupRoute = await import("../app/api/v1/groups/[id]/route");
    membersRoute = await import("../app/api/v1/groups/[id]/members/route");

    await makeUser("me", "Social Me");
    await makeUser("friend", "Social Friend");
    await makeUser("other", "Social Other");
    await makeUser("stranger", "Social Stranger");
    await prisma.friendship.create({
      data: { ...pair(users.me.id, users.friend.id), status: "ACCEPTED", requestedById: users.me.id },
    });
    // Timeline: I paid 100.00 dinner (friend owes 50), friend paid 40.00
    // taxi (I owe 20), friend settled 5.00 confirmed, one voided expense
    // that must move nothing. Net: +50 -20 -5 = +25.00.
    const expense = (data: Record<string, unknown>, splits: { userId: string; amountOwedInCents: number }[]) =>
      prisma.expense.create({ data: { currency: "USD", ...data, splits: { create: splits } } });
    await expense(
      { description: "Dinner", amountInCents: 10000, paidById: users.me.id, date: new Date("2026-12-01T00:00:00Z") },
      [{ userId: users.me.id, amountOwedInCents: 5000 }, { userId: users.friend.id, amountOwedInCents: 5000 }],
    );
    await expense(
      { description: "Taxi", amountInCents: 4000, paidById: users.friend.id, date: new Date("2026-12-02T00:00:00Z") },
      [{ userId: users.me.id, amountOwedInCents: 2000 }, { userId: users.friend.id, amountOwedInCents: 2000 }],
    );
    await expense(
      { description: "Voided", amountInCents: 9000, paidById: users.me.id, voidedAt: new Date(), date: new Date("2026-12-03T00:00:00Z") },
      [{ userId: users.me.id, amountOwedInCents: 4500 }, { userId: users.friend.id, amountOwedInCents: 4500 }],
    );
    await prisma.settlement.create({
      data: {
        fromUserId: users.friend.id, toUserId: users.me.id, amountInCents: 500,
        currency: "USD", status: "CONFIRMED", recordedById: users.friend.id, createdAt: new Date("2026-12-04T00:00:00Z"),
      },
    });
  }, 60000);

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } }).catch(() => {});
    for (const id of userIds) await prisma.user.delete({ where: { id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } }).catch(() => {});
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("verify-device completes a login challenge end to end, single-use", async () => {
    mail.sendEmail.mockClear();
    const loginRes = await login(req("/api/v1/auth/login", {
      method: "POST", body: { email: users.me.email, password },
    }));
    expect(loginRes.status).toBe(401);
    const challenge = (await loginRes.json()).challenge;
    const code = mail.sendEmail.mock.calls[0][0].html as string;
    expect(code).toMatch(/^\d{6}$/);

    const wrong = await verifyDevice(req("/api/v1/auth/verify-device", {
      method: "POST", body: { challengeId: challenge.id, code: code === "000000" ? "000001" : "000000" },
    }));
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error.code).toBe("code_mismatch");

    const ok = await verifyDevice(req("/api/v1/auth/verify-device", {
      method: "POST", body: { challengeId: challenge.id, code },
    }));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.deviceToken).toBeTruthy();
    expect(body.user).toMatchObject({ id: users.me.id, email: users.me.email });
    // Device token is stored only as a hash, with a future expiry.
    const row = await prisma.trustedDevice.findUnique({ where: { tokenHash: device.hashDeviceToken(body.deviceToken) } });
    expect(row?.userId).toBe(users.me.id);
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());
    // The minted device token now skips the gate on the next login.
    const again = await login(req("/api/v1/auth/login", {
      method: "POST", body: { email: users.me.email, password, deviceToken: body.deviceToken },
    }));
    expect(again.status).toBe(200);

    // Replay of the consumed challenge is rejected generically.
    const replay = await verifyDevice(req("/api/v1/auth/verify-device", {
      method: "POST", body: { challengeId: challenge.id, code },
    }));
    expect(replay.status).toBe(401);
    expect((await replay.json()).error.code).toBe("code_invalid");
  }, 60000);

  it("verify-device: expired, locked, unknown, and trust opt-out", async () => {
    const mkChallenge = async (over: Record<string, unknown> = {}) =>
      prisma.loginChallenge.create({
        data: {
          userId: users.other.id, codeHash: device.hashLoginCode("123456"), userAgent: "test",
          ipAddress: "198.51.100.9", city: "Denver", region: "CO", country: "US",
          expiresAt: new Date(Date.now() + 10 * 60 * 1000), ...over,
        },
      });
    const verify = (challengeId: string, code: string, extra: Record<string, unknown> = {}) =>
      verifyDevice(req("/api/v1/auth/verify-device", { method: "POST", body: { challengeId, code, ...extra } }));

    const expired = await mkChallenge({ expiresAt: new Date(Date.now() - 1000) });
    expect((await verify(expired.id, "123456")).status).toBe(401);
    expect((await (await verify("no-such-challenge", "123456")).json()).error.code).toBe("code_invalid");

    // Five wrong guesses lock the challenge; the right code then fails too.
    const locked = await mkChallenge();
    for (let i = 0; i < 5; i++) expect((await verify(locked.id, "999999")).status).toBe(401);
    const afterLock = await verify(locked.id, "123456");
    expect(afterLock.status).toBe(401);
    expect((await afterLock.json()).error.code).toBe("code_invalid");

    // trust:false mints a session but no device token or trust row.
    const before = await prisma.trustedDevice.count({ where: { userId: users.other.id } });
    const fresh = await mkChallenge();
    const res = await verify(fresh.id, "123456", { trust: false });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.token).toBeTruthy();
    expect(body.deviceToken).toBeNull();
    expect(await prisma.trustedDevice.count({ where: { userId: users.other.id } })).toBe(before);
  }, 60000);

  it("friends list and detail reconcile; timeline paginates", async () => {
    const list = await friendsRoute.GET(req("/api/v1/friends", { token: tokens.me }));
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(listBody.friends).toEqual([expect.objectContaining({ id: users.friend.id, netCents: 2500 })]);

    const detail = await friendRoute.GET(req(`/api/v1/friends/${users.friend.id}`, { token: tokens.me }), params(users.friend.id));
    expect(detail.status).toBe(200);
    const body = await detail.json();
    expect(body.netCents).toBe(2500);
    expect(body.total).toBe(3); // #352 deleted expense hidden
    const deltas = body.timeline.map((t: { deltaCents: number }) => t.deltaCents);
    expect(deltas.reduce((a: number, b: number) => a + b, 0)).toBe(body.netCents);
    // Newest first; its balance-after is the headline net, and the
    // deleted expense is hidden from the normal timeline (#352).
    expect(body.timeline[0].balanceAfterCents).toBe(2500);
    expect(body.timeline.find((t: { description?: string }) => t.description === "Voided")).toBeUndefined();
    // Settlement rows carry who recorded them so the app can offer the
    // right lifecycle actions without a second round trip.
    const settlementRow = body.timeline.find((t: { kind: string }) => t.kind === "settlement");
    expect(settlementRow).toMatchObject({ status: "CONFIRMED", recordedById: users.friend.id, voidRequestedById: null });

    const page1 = await (await friendRoute.GET(
      req(`/api/v1/friends/${users.friend.id}?limit=2`, { token: tokens.me }), params(users.friend.id),
    )).json();
    expect(page1.timeline).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await (await friendRoute.GET(
      req(`/api/v1/friends/${users.friend.id}?limit=2&cursor=${page1.nextCursor}`, { token: tokens.me }), params(users.friend.id),
    )).json();
    expect(page2.timeline).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    const ids = [...page1.timeline, ...page2.timeline].map((t: { id: string }) => t.id);
    expect(new Set(ids).size).toBe(3);

    // No friendship row, and a bare pending request, both 404.
    const stranger = await friendRoute.GET(req(`/api/v1/friends/${users.stranger.id}`, { token: tokens.me }), params(users.stranger.id));
    expect(stranger.status).toBe(404);
    await prisma.friendship.create({
      data: { ...pair(users.me.id, users.stranger.id), status: "PENDING", requestedById: users.stranger.id },
    });
    const barePending = await friendRoute.GET(req(`/api/v1/friends/${users.stranger.id}`, { token: tokens.me }), params(users.stranger.id));
    expect(barePending.status).toBe(404);
    // Unauthenticated is the one 401 shape.
    expect((await friendsRoute.GET(req("/api/v1/friends"))).status).toBe(401);
  }, 60000);

  it("friend add/accept/decline/cancel/remove/block mirror web rules", async () => {
    const post = (path: string, token: string, body?: unknown) => req(path, { method: "POST", token, body });
    // Self and invalid are rejected, never crash.
    const self = await friendsRoute.POST(post("/api/v1/friends", tokens.me, { email: users.me.email }));
    expect(self.status).toBe(400);
    expect((await self.json()).error.code).toBe("own_email");
    expect((await friendsRoute.POST(post("/api/v1/friends", tokens.me, { email: "nope" }))).status).toBe(400);

    // Add an existing user: non-revealing request_sent, then they accept.
    const add = await friendsRoute.POST(post("/api/v1/friends", tokens.me, { email: users.other.email }));
    expect(await add.json()).toEqual({ status: "request_sent" });
    const accept = await friendActionRoute("accept");
    // Cross-user denial: stranger cannot accept a request not addressed to them.
    const denied = await accept(post(`/api/v1/friends/${users.me.id}/accept`, tokens.stranger), params(users.me.id));
    expect((await denied.json()).applied).toBe(false);
    const accepted = await accept(post(`/api/v1/friends/${users.me.id}/accept`, tokens.other), params(users.me.id));
    expect((await accepted.json()).applied).toBe(true);

    // Add a brand-new email: placeholder + pending, same response shape.
    const inviteEmail = `social-new-${suffix}@example.com`;
    const invite = await friendsRoute.POST(post("/api/v1/friends", tokens.me, { email: inviteEmail }));
    expect(await invite.json()).toEqual({ status: "request_sent" });
    const placeholder = await prisma.user.findUnique({ where: { email: inviteEmail } });
    expect(placeholder?.isPlaceholder).toBe(true);
    if (placeholder) userIds.push(placeholder.id);

    // Decline the stranger's pending request; expenses would stand.
    const decline = await friendActionRoute("decline");
    const declined = await decline(post(`/api/v1/friends/${users.stranger.id}/decline`, tokens.me), params(users.stranger.id));
    expect((await declined.json()).applied).toBe(true);
    expect(await prisma.friendship.count({ where: pair(users.me.id, users.stranger.id) })).toBe(0);

    // Cancel my outgoing request to the placeholder.
    const cancel = await friendActionRoute("cancel");
    const cancelled = await cancel(post(`/api/v1/friends/${placeholder.id}/cancel`, tokens.me), params(placeholder.id));
    expect((await cancelled.json()).applied).toBe(true);

    // Block other; other cannot remove my block; I can unblock via remove.
    const block = await friendActionRoute("block");
    const remove = await friendActionRoute("remove");
    expect((await (await block(post(`/api/v1/friends/${users.other.id}/block`, tokens.me), params(users.other.id))).json()).applied).toBe(true);
    // While blocked, other re-adding me silently no-ops with request_sent.
    const readd = await friendsRoute.POST(post("/api/v1/friends", tokens.other, { email: users.me.email }));
    expect(await readd.json()).toEqual({ status: "request_sent" });
    const row = await prisma.friendship.findUnique({ where: { userAId_userBId: pair(users.me.id, users.other.id) } });
    expect(row?.status).toBe("BLOCKED");
    expect((await (await remove(post(`/api/v1/friends/${users.me.id}/remove`, tokens.other), params(users.me.id))).json()).applied).toBe(false);
    expect((await (await remove(post(`/api/v1/friends/${users.other.id}/remove`, tokens.me), params(users.other.id))).json()).applied).toBe(true);
    // Removing a friend never touches expenses.
    const before = await prisma.expense.count({ where: { paidById: users.me.id, voidedAt: null } });
    expect((await (await remove(post(`/api/v1/friends/${users.friend.id}/remove`, tokens.me), params(users.friend.id))).json()).applied).toBe(true);
    expect(await prisma.expense.count({ where: { paidById: users.me.id, voidedAt: null } })).toBe(before);
    // Restore the friendship for any later assertions.
    await prisma.friendship.create({
      data: { ...pair(users.me.id, users.friend.id), status: "ACCEPTED", requestedById: users.me.id },
    });
  }, 60000);

  it("groups: create, invite, accept/decline, detail, leave, denials", async () => {
    const post = (path: string, token: string, body?: unknown) => req(path, { method: "POST", token, body });
    const created = await groupsRoute.POST(post("/api/v1/groups", tokens.me, {
      name: `Social Trip ${suffix}`, type: "trip", baseCurrency: "USD",
      inviteEmails: [users.friend.email, `social-guest-${suffix}@example.com`],
    }));
    expect(created.status).toBe(201);
    const group = (await created.json()).group;
    groupIds.push(group.id);
    expect(group).toMatchObject({ memberCount: 1, netCents: 0 });

    // Invited friend sees only the invitation; stranger 404s everywhere.
    const invited = await (await groupRoute.GET(req(`/api/v1/groups/${group.id}`, { token: tokens.friend }), params(group.id))).json();
    expect(invited.membershipStatus).toBe("INVITED");
    expect(invited.members).toBeUndefined();
    expect(invited.expenses).toBeUndefined();
    expect(invited.settlements).toBeUndefined();
    expect((await groupRoute.GET(req(`/api/v1/groups/${group.id}`, { token: tokens.stranger }), params(group.id))).status).toBe(404);
    const addMembersDenied = await membersRoute.POST(
      post(`/api/v1/groups/${group.id}/members`, tokens.stranger, { email: users.other.email }), params(group.id),
    );
    expect(addMembersDenied.status).toBe(404);

    // Friend accepts: membership + accepted friendship with inviter.
    const acceptInvite = await groupActionRoute("accept-invite");
    const joined = await acceptInvite(post(`/api/v1/groups/${group.id}/accept-invite`, tokens.friend), params(group.id));
    expect((await joined.json()).status).toBe("joined");
    const friendship = await prisma.friendship.findUnique({ where: { userAId_userBId: pair(users.me.id, users.friend.id) } });
    expect(friendship?.status).toBe("ACCEPTED");

    // Group expense: I paid 60.00 split evenly; detail nets + settle plan.
    await prisma.expense.create({
      data: {
        description: "Hotel", amountInCents: 6000, currency: "USD", paidById: users.me.id, groupId: group.id,
        splits: { create: [{ userId: users.me.id, amountOwedInCents: 3000 }, { userId: users.friend.id, amountOwedInCents: 3000 }] },
      },
    });
    await prisma.settlement.create({
      data: {
        fromUserId: users.friend.id, toUserId: users.me.id, amountInCents: 1200,
        currency: "USD", status: "PENDING", recordedById: users.friend.id, groupId: group.id,
      },
    });
    const detail = await (await groupRoute.GET(req(`/api/v1/groups/${group.id}`, { token: tokens.me }), params(group.id))).json();
    expect(detail.group).toMatchObject({ memberCount: 2, netCents: 3000 });
    expect(detail.members.find((m: { id: string }) => m.id === users.friend.id).netCents).toBe(-3000);
    expect(detail.settlePlan).toEqual([
      expect.objectContaining({ fromUserId: users.friend.id, toUserId: users.me.id, amountCents: 3000 }),
    ]);
    expect(detail.expenses).toHaveLength(1);
    expect(detail.pendingInvitations).toHaveLength(1);
    // Recorded payments ride along for in-group confirm/reject/void; a
    // pending one does not count toward balances yet.
    expect(detail.settlements).toEqual([
      expect.objectContaining({
        fromUserId: users.friend.id, toUserId: users.me.id, amountCents: 1200,
        status: "PENDING", countsTowardBalances: false, recordedById: users.friend.id,
      }),
    ]);

    // Invite other by user id; other declines; re-invite is refused.
    const added = await membersRoute.POST(
      post(`/api/v1/groups/${group.id}/members`, tokens.me, { userIds: [users.other.id] }), params(group.id),
    );
    expect((await added.json()).recorded).toBe(1);
    const declineInvite = await groupActionRoute("decline-invite");
    expect((await (await declineInvite(post(`/api/v1/groups/${group.id}/decline-invite`, tokens.other), params(group.id))).json()).applied).toBe(true);
    const reinvite = await membersRoute.POST(
      post(`/api/v1/groups/${group.id}/members`, tokens.me, { email: users.other.email }), params(group.id),
    );
    expect(reinvite.status).toBe(409);
    expect((await reinvite.json()).error.code).toBe("member_previously_declined");

    // List shows the group with its net.
    const list = await (await groupsRoute.GET(req("/api/v1/groups", { token: tokens.me }))).json();
    expect(list.groups).toEqual([expect.objectContaining({ id: group.id, netCents: 3000, memberCount: 2 })]);

    // Friend leaves with a nonzero balance: allowed, balance reported,
    // expenses stand. Leaving again 404s.
    const leave = await groupActionRoute("leave");
    const left = await (await leave(post(`/api/v1/groups/${group.id}/leave`, tokens.friend), params(group.id))).json();
    expect(left).toMatchObject({ status: "left", applied: true, balanceCents: -3000 });
    expect(await prisma.expense.count({ where: { groupId: group.id } })).toBe(1);
    expect((await leave(post(`/api/v1/groups/${group.id}/leave`, tokens.friend), params(group.id))).status).toBe(404);
  }, 60000);
});
