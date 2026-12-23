import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";

// iOS-gap endpoints: GET /api/v1/activity, POST
// /api/v1/auth/change-password, GET/DELETE /api/v1/trusted-devices,
// DELETE /api/v1/settings/default-split/:id (+ PUT replace-per-scope).
// DB-backed, skipped without DATABASE_URL; test DB only via the runner.
try {
  for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("mobile API v1 iOS gaps", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authUtils: any, device: any, activity: any, changePw: any,
    devices: any, deviceById: any, defaultSplit: any, defaultSplitById: any, meRoute: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "Ios-Gaps-2026!";
  const userIds: string[] = [];

  const request = (path: string, opts: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    new Request(`http://localhost${path}`, {
      method: opts.method ?? "GET",
      headers: {
        "content-type": "application/json",
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers ?? {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  const outcome = async (res: Response) => ({ status: res.status, code: (await res.clone().json()).error?.code });

  async function session(userId: string): Promise<string> {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId, expiresAt: authUtils.sessionExpiry() } });
    return token;
  }
  async function makeUser(name: string) {
    const user = await prisma.user.create({
      data: {
        name, email: `${name.toLowerCase()}-${suffix}@example.com`, emailVerifiedAt: new Date(),
        passwordHash: await authUtils.hashPassword(password),
      },
    });
    userIds.push(user.id);
    return { user, token: await session(user.id) };
  }
  async function befriend(a: string, b: string) {
    const [userAId, userBId] = [a, b].sort();
    await prisma.friendship.create({ data: { userAId, userBId, status: "ACCEPTED", requestedById: a } });
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authUtils = await import("../lib/auth-utils");
    device = await import("../lib/device");
    activity = (await import("../app/api/v1/activity/route")).GET;
    changePw = (await import("../app/api/v1/auth/change-password/route")).POST;
    devices = (await import("../app/api/v1/trusted-devices/route")).GET;
    deviceById = (await import("../app/api/v1/trusted-devices/[id]/route")).DELETE;
    defaultSplit = await import("../app/api/v1/settings/default-split/route");
    defaultSplitById = (await import("../app/api/v1/settings/default-split/[id]/route")).DELETE;
    meRoute = await import("../app/api/v1/me/route");
  });

  afterAll(async () => {
    await prisma.activity.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { subjectId: { in: userIds } }] } });
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.settlement.deleteMany({ where: { OR: [{ fromUserId: { in: userIds } }, { toUserId: { in: userIds } }] } });
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("activity: own expenses/settlements/declines only, newest first, cursor pages without dupes", async () => {
    const me = await makeUser("ActMe");
    const friend = await makeUser("ActFriend");
    const stranger = await makeUser("ActStranger");
    const stranger2 = await makeUser("ActStranger2");
    await befriend(me.user.id, friend.user.id);
    const t = (mins: number) => new Date(Date.now() - mins * 60_000);

    // Mine: expense I paid, expense friend paid splitting with me,
    // settlement friend -> me, decline of my request by friend.
    const e1 = await prisma.expense.create({
      data: {
        description: "Dinner", amountInCents: 5000, paidById: me.user.id, createdAt: t(40),
        splits: { create: [{ userId: me.user.id, amountOwedInCents: 2500 }, { userId: friend.user.id, amountOwedInCents: 2500 }] },
      },
    });
    const e2 = await prisma.expense.create({
      data: {
        description: "Taxi", amountInCents: 3000, paidById: friend.user.id, createdAt: t(30),
        splits: { create: [{ userId: me.user.id, amountOwedInCents: 1500 }, { userId: friend.user.id, amountOwedInCents: 1500 }] },
      },
    });
    const s1 = await prisma.settlement.create({
      data: { fromUserId: friend.user.id, toUserId: me.user.id, amountInCents: 1000, status: "PENDING", recordedById: friend.user.id, createdAt: t(20) },
    });
    const d1 = await prisma.activity.create({
      data: { groupId: null, userId: friend.user.id, type: "friend_request_declined", subjectId: me.user.id, message: "A friend request was declined", data: {}, createdAt: t(10) },
    });
    // Strangers': must never leak into my feed.
    await prisma.expense.create({
      data: {
        description: "Secret", amountInCents: 9999, paidById: stranger.user.id, createdAt: t(5),
        splits: { create: [{ userId: stranger.user.id, amountOwedInCents: 5000 }, { userId: stranger2.user.id, amountOwedInCents: 4999 }] },
      },
    });
    await prisma.settlement.create({
      data: { fromUserId: stranger.user.id, toUserId: stranger2.user.id, amountInCents: 777, status: "CONFIRMED", createdAt: t(4) },
    });
    await prisma.activity.create({
      data: { groupId: null, userId: stranger.user.id, type: "friend_request_declined", subjectId: stranger2.user.id, message: "A friend request was declined", data: {}, createdAt: t(3) },
    });

    expect(await outcome(await activity(request("/api/v1/activity")))).toEqual({ status: 401, code: "unauthorized" });
    expect(await outcome(await activity(request("/api/v1/activity?limit=0", { token: me.token })))).toEqual({ status: 400, code: "invalid_limit" });
    expect(await outcome(await activity(request("/api/v1/activity?cursor=garbage!!", { token: me.token })))).toEqual({ status: 400, code: "invalid_cursor" });

    const all = await (await activity(request("/api/v1/activity", { token: me.token }))).json();
    expect(all.nextCursor).toBeNull();
    expect(all.activity.map((a: { id: string }) => a.id)).toEqual([d1.id, s1.id, e2.id, e1.id]);
    expect(JSON.stringify(all)).not.toContain("Secret");
    const [decline, settle, taxi, dinner] = all.activity;
    expect(decline).toMatchObject({
      type: "friend_request_declined",
      actor: { id: friend.user.id, name: "ActFriend" },
      subject: { id: me.user.id },
      group: null,
      message: "ActFriend declined your friend request",
      data: { declinedByMe: false },
    });
    expect(settle).toMatchObject({
      type: "settlement",
      actor: { id: friend.user.id },
      subject: { id: me.user.id },
      message: "ActFriend paid you",
      data: { amountCents: 1000, currency: "USD", status: "PENDING", countsTowardBalance: false },
    });
    expect(taxi.message).toBe("ActFriend paid for \u201cTaxi\u201d");
    expect(dinner).toMatchObject({
      type: "expense",
      actor: { id: me.user.id, name: "ActMe" },
      subject: null,
      message: "You paid for \u201cDinner\u201d",
      data: { amountCents: 5000, voided: false, hasReceipt: false },
    });
    expect(dinner.data.participants).toHaveLength(2);
    expect(Date.parse(dinner.createdAt)).not.toBeNaN();

    // Cursor walk: 2 + 2, no dupes, ends with nextCursor null.
    const page1 = await (await activity(request("/api/v1/activity?limit=2", { token: me.token }))).json();
    expect(page1.activity.map((a: { id: string }) => a.id)).toEqual([d1.id, s1.id]);
    expect(typeof page1.nextCursor).toBe("string");
    const page2 = await (await activity(request(`/api/v1/activity?limit=2&cursor=${encodeURIComponent(page1.nextCursor)}`, { token: me.token }))).json();
    expect(page2.activity.map((a: { id: string }) => a.id)).toEqual([e2.id, e1.id]);
    expect(page2.nextCursor).toBeNull();

    // Limit above the cap clamps instead of erroring.
    const clamped = await activity(request("/api/v1/activity?limit=500", { token: me.token }));
    expect(clamped.status).toBe(200);
  }, 60000);

  it("change-password: wrong current, weak new, success revokes other sessions + devices, keeps caller", async () => {
    const me = await makeUser("PwMe");
    const otherSession = await session(me.user.id);
    await prisma.trustedDevice.create({
      data: {
        userId: me.user.id, tokenHash: device.hashDeviceToken(`dev-${suffix}`),
        userAgent: "Mozilla/5.0 (iPhone)", ipAddress: "203.0.113.9",
        city: "Denver", region: "CO", country: "US", expiresAt: device.deviceTrustExpiry(),
      },
    });
    const post = (token: string | undefined, body: unknown) =>
      changePw(request("/api/v1/auth/change-password", { method: "POST", token, body }));

    expect(await outcome(await post(undefined, { currentPassword: password, newPassword: "New-Pass-2026!" })))
      .toEqual({ status: 401, code: "unauthorized" });
    expect(await outcome(await post(me.token, {}))).toEqual({ status: 400, code: "invalid_request" });
    expect(await outcome(await post(me.token, { currentPassword: "not-it", newPassword: "New-Pass-2026!" })))
      .toEqual({ status: 403, code: "current_password_wrong" });
    expect(await outcome(await post(me.token, { currentPassword: password, newPassword: "short" })))
      .toEqual({ status: 400, code: "password_too_short" });
    expect(await outcome(await post(me.token, { currentPassword: password, newPassword: "x".repeat(73) })))
      .toEqual({ status: 400, code: "password_too_long" });
    // Nothing changed yet: old password still verifies.
    const before = await prisma.user.findUnique({ where: { id: me.user.id } });
    expect(await authUtils.verifyPassword(password, before.passwordHash)).toBe(true);

    const ok = await post(me.token, { currentPassword: password, newPassword: "New-Pass-2026!" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "password_changed" });
    const after = await prisma.user.findUnique({ where: { id: me.user.id } });
    expect(await authUtils.verifyPassword(password, after.passwordHash)).toBe(false);
    expect(await authUtils.verifyPassword("New-Pass-2026!", after.passwordHash)).toBe(true);
    // Caller session alive, other session revoked, devices un-trusted.
    expect((await meRoute.GET(request("/api/v1/me", { token: me.token }))).status).toBe(200);
    expect((await meRoute.GET(request("/api/v1/me", { token: otherSession }))).status).toBe(401);
    expect(await prisma.trustedDevice.count({ where: { userId: me.user.id } })).toBe(0);
  }, 60000);

  it("change-password: five wrong currents lock out even the right one", async () => {
    const me = await makeUser("PwLocked");
    const post = (currentPassword: string) =>
      changePw(request("/api/v1/auth/change-password", {
        method: "POST", token: me.token, body: { currentPassword, newPassword: "New-Pass-2026!" },
      }));
    for (let i = 0; i < 5; i++) expect((await post(`guess-${i}`)).status).toBe(403);
    expect(await outcome(await post(password))).toEqual({ status: 429, code: "too_many_attempts" });
    const row = await prisma.user.findUnique({ where: { id: me.user.id } });
    expect(await authUtils.verifyPassword(password, row.passwordHash)).toBe(true);
  }, 60000);

  it("trusted-devices: own only, no hash exposed, isCurrent via header, delete own vs other's 404", async () => {
    const me = await makeUser("DevMe");
    const other = await makeUser("DevOther");
    const myDeviceToken = `my-device-${suffix}`;
    const mk = (userId: string, token: string, ua: string) =>
      prisma.trustedDevice.create({
        data: {
          userId, tokenHash: device.hashDeviceToken(token), userAgent: ua,
          ipAddress: "198.51.100.7", city: "Austin", region: "TX", country: "US",
          expiresAt: device.deviceTrustExpiry(),
        },
      });
    const mine = await mk(me.user.id, myDeviceToken, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1");
    const theirs = await mk(other.user.id, `their-device-${suffix}`, "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0");

    expect((await devices(request("/api/v1/trusted-devices"))).status).toBe(401);
    const listed = await (await devices(request("/api/v1/trusted-devices", {
      token: me.token, headers: { "x-device-token": myDeviceToken },
    }))).json();
    expect(listed.trustedDevices).toHaveLength(1);
    expect(listed.trustedDevices[0]).toMatchObject({
      id: mine.id, label: "Safari on iPhone", isCurrent: true, expired: false,
      city: "Austin", ipAddress: "198.51.100.7",
    });
    expect(JSON.stringify(listed)).not.toContain("tokenHash");
    expect(JSON.stringify(listed)).not.toContain(mine.tokenHash);
    // Without the header nothing claims to be current.
    const anon = await (await devices(request("/api/v1/trusted-devices", { token: me.token }))).json();
    expect(anon.trustedDevices[0].isCurrent).toBe(false);

    const del = (token: string, id: string) =>
      deviceById(request(`/api/v1/trusted-devices/${id}`, { method: "DELETE", token }), { params: Promise.resolve({ id }) });
    expect(await outcome(await del(me.token, theirs.id))).toEqual({ status: 404, code: "trusted_device_not_found" });
    expect(await prisma.trustedDevice.count({ where: { id: theirs.id } })).toBe(1);
    const removed = await del(me.token, mine.id);
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ deleted: true });
    expect(await outcome(await del(me.token, mine.id))).toEqual({ status: 404, code: "trusted_device_not_found" });
  }, 60000);

  it("default-split: PUT replaces per scope, both scopes rejected, DELETE own vs other's 404", async () => {
    const me = await makeUser("SplitMe");
    const friend = await makeUser("SplitFriend");
    const other = await makeUser("SplitOther");
    await befriend(me.user.id, friend.user.id);
    const put = (token: string, body: unknown) =>
      defaultSplit.PUT(request("/api/v1/settings/default-split", { method: "PUT", token, body }));
    const list = async (token: string) =>
      (await (await defaultSplit.GET(request("/api/v1/settings/default-split", { token }))).json()).defaultSplits;

    expect((await put(me.token, { percentage: 60, otherUserId: friend.user.id })).status).toBe(201);
    expect((await put(me.token, { percentage: 40, otherUserId: friend.user.id })).status).toBe(201);
    const mine = await list(me.token);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ percentage: 40, otherUserId: friend.user.id, groupId: null });

    const both = await put(me.token, { percentage: 50, groupId: "whatever", otherUserId: friend.user.id });
    expect(await outcome(both)).toEqual({ status: 400, code: "default_split_scope" });

    const del = (token: string, id: string) =>
      defaultSplitById(request(`/api/v1/settings/default-split/${id}`, { method: "DELETE", token }), { params: Promise.resolve({ id }) });
    expect(await outcome(await del(other.token, mine[0].id))).toEqual({ status: 404, code: "default_split_not_found" });
    expect(await list(me.token)).toHaveLength(1);
    const removed = await del(me.token, mine[0].id);
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ deleted: true });
    expect(await list(me.token)).toHaveLength(0);
  }, 60000);
});
