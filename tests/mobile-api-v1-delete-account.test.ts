import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";

// DELETE /api/v1/me contract. The rules themselves live in
// lib/account-deletion.ts, shared with the web form (whose own test is
// account-deletion.test.ts). DB-backed, skipped without DATABASE_URL.
try {
  for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("DELETE /api/v1/me", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authUtils: any, me: any, bootstrap: any, login: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = "Delete-Me-2026!";
  const userIds: string[] = [];

  const request = (method: string, token?: string, body?: unknown, path = "/api/v1/me") =>
    new Request(`http://localhost${path}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const outcome = async (res: Response) => ({ status: res.status, code: (await res.json()).error?.code });

  async function session(userId: string): Promise<string> {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId, expiresAt: authUtils.sessionExpiry() } });
    return token;
  }
  async function makeUser(name: string) {
    const user = await prisma.user.create({
      data: {
        name, email: `${name.toLowerCase()}-${suffix}@example.com`, emailVerifiedAt: new Date(),
        passwordHash: await authUtils.hashPassword(password), venmoHandle: "@someone",
      },
    });
    userIds.push(user.id);
    return { user, token: await session(user.id) };
  }

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authUtils = await import("../lib/auth-utils");
    me = await import("../app/api/v1/me/route");
    bootstrap = (await import("../app/api/v1/bootstrap/route")).GET;
    login = (await import("../app/api/v1/auth/login/route")).POST;
  });

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: suffix } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it("no token or a dead token is 401", async () => {
    expect(await outcome(await me.DELETE(request("DELETE", undefined, { currentPassword: password })))).toEqual({ status: 401, code: "unauthorized" });
    expect(await outcome(await me.DELETE(request("DELETE", "nope", { currentPassword: password })))).toEqual({ status: 401, code: "unauthorized" });
  });

  it("missing or wrong password changes nothing and keeps the session", async () => {
    const { user, token } = await makeUser("Wrong");
    for (const body of [undefined, {}, { currentPassword: "" }]) {
      expect(await outcome(await me.DELETE(request("DELETE", token, body)))).toEqual({ status: 400, code: "invalid_request" });
    }
    expect(await outcome(await me.DELETE(request("DELETE", token, { currentPassword: "not-it" })))).toEqual({ status: 403, code: "current_password_wrong" });
    expect((await me.GET(request("GET", token))).status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({ name: "Wrong", email: user.email, isPlaceholder: false });
  });

  it("five wrong passwords lock out even the right one", async () => {
    const { user, token } = await makeUser("Locked");
    for (let i = 0; i < 5; i++) {
      expect((await me.DELETE(request("DELETE", token, { currentPassword: `guess-${i}` }))).status).toBe(403);
    }
    expect(await outcome(await me.DELETE(request("DELETE", token, { currentPassword: password })))).toEqual({ status: 429, code: "too_many_attempts" });
    expect((await prisma.user.findUnique({ where: { id: user.id } })).email).toBe(user.email);
  }, 60000);

  it("deletes with an open balance: identity gone, every session dead, friend's ledger intact", async () => {
    const leaver = await makeUser("Leaver");
    const friend = await makeUser("Friend");
    const otherSession = await session(leaver.user.id);
    await prisma.pushToken.create({ data: { userId: leaver.user.id, token: `push-${suffix}`, platform: "ios" } });
    const [userAId, userBId] = [leaver.user.id, friend.user.id].sort();
    await prisma.friendship.create({ data: { userAId, userBId, status: "ACCEPTED", requestedById: leaver.user.id } });
    await prisma.expense.create({
      data: {
        description: "Dinner", amountInCents: 5000, paidById: leaver.user.id,
        splits: { create: [{ userId: leaver.user.id, amountOwedInCents: 2500 }, { userId: friend.user.id, amountOwedInCents: 2500 }] },
      },
    });
    const friendTotals = async () => (await (await bootstrap(request("GET", friend.token, undefined, "/api/v1/bootstrap"))).json());
    expect((await friendTotals()).totals.netCents).toBe(-2500);

    const res = await me.DELETE(request("DELETE", leaver.token, { currentPassword: password }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    expect(await prisma.user.findUnique({ where: { id: leaver.user.id } })).toMatchObject({
      name: "Deleted user", email: `deleted-${leaver.user.id}@deleted.splitmojo.invalid`,
      passwordHash: null, venmoHandle: null, isPlaceholder: true,
    });
    for (const token of [leaver.token, otherSession]) {
      expect((await me.GET(request("GET", token))).status).toBe(401);
      expect((await me.DELETE(request("DELETE", token, { currentPassword: password }))).status).toBe(401);
    }
    expect(await prisma.pushToken.count({ where: { userId: leaver.user.id } })).toBe(0);
    expect(await outcome(await login(request("POST", undefined, { email: leaver.user.email, password }, "/api/v1/auth/login")))).toEqual({ status: 401, code: "invalid_credentials" });

    const after = await friendTotals();
    expect(after.totals.netCents).toBe(-2500);
    expect(after.balances).toEqual([expect.objectContaining({ name: "Deleted user", netCents: -2500 })]);
  }, 30000);
});
