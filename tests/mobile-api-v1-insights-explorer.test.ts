import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";

// GET /api/v1/insights/explorer: the web Insights figures for mobile.
// DB-backed, skipped without DATABASE_URL; test DB only via the runner.
try {
  for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("mobile API v1 insights explorer", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, authUtils: any, explorer: any, legacy: any, lib: any, data: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const userIds: string[] = [];
  const ids: Record<string, string> = {};
  let token = "";
  let groupId = "";
  const DAY = 86_400_000;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

  const call = (query = "", auth = token) =>
    explorer(new Request(`http://localhost/api/v1/insights/explorer${query}`, {
      headers: auth ? { authorization: `Bearer ${auth}` } : {},
    }));
  const sum = (rows: { cents: number }[]) => rows.reduce((total, row) => total + row.cents, 0);

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    authUtils = await import("../lib/auth-utils");
    lib = await import("../lib/insights");
    data = await import("../lib/data");
    explorer = (await import("../app/api/v1/insights/explorer/route")).GET;
    legacy = (await import("../app/api/v1/insights/route")).GET;
    const passwordHash = await authUtils.hashPassword("Explorer-2026!");
    for (const name of ["Me", "Maya", "Noah", "Stranger"]) {
      const user = await prisma.user.create({
        data: { name, email: `${name.toLowerCase()}-${suffix}@example.com`, emailVerifiedAt: new Date(), passwordHash },
      });
      ids[name] = user.id;
      userIds.push(user.id);
    }
    token = authUtils.generateSessionToken();
    await prisma.session.create({
      data: { tokenHash: authUtils.hashToken(token), userId: ids.Me, expiresAt: authUtils.sessionExpiry() },
    });
    const group = await prisma.group.create({
      data: { name: `Trip ${suffix}`, members: { create: [{ userId: ids.Me }, { userId: ids.Noah }] } },
    });
    groupId = group.id;
    const expense = (
      daysAgo: number, description: string, category: string, paidBy: string,
      shares: Record<string, number>, extra: Record<string, unknown> = {},
    ) =>
      prisma.expense.create({
        data: {
          description, category, currency: "USD", date: new Date(today - daysAgo * DAY), paidById: ids[paidBy],
          amountInCents: Object.values(shares).reduce((a, b) => a + b, 0),
          splits: { create: Object.entries(shares).map(([name, cents]) => ({ userId: ids[name], amountOwedInCents: cents })) },
          ...extra,
        },
      });
    await expense(0, "Dinner", "Food", "Me", { Me: 3000, Maya: 2000 });
    await expense(1, "Taxi", "Travel", "Maya", { Me: 1500, Maya: 1500 });
    await expense(2, "Museum", "Fun", "Noah", { Me: 1000, Noah: 1000 }, { groupId });
    await expense(9, "Older dinner", "Food", "Maya", { Me: 1000, Maya: 1000 });
    await expense(-3, "Booked ahead", "Food", "Me", { Me: 9900, Maya: 100 });
    await expense(0, "Voided", "Food", "Me", { Me: 7700, Maya: 100 }, { voidedAt: new Date() });
    await expense(0, "Not mine", "Food", "Stranger", { Stranger: 8800 });
  }, 60_000);

  afterAll(async () => {
    await prisma.expense.deleteMany({ where: { paidById: { in: userIds } } });
    await prisma.group.deleteMany({ where: { id: groupId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  it("rejects no session and bad input readably", async () => {
    expect((await call("", "")).status).toBe(401);
    for (const [query, code] of [["?period=yearly", "invalid_period"], ["?period=month&month=2026-13", "invalid_month"], ["?month=soon", "invalid_month"]]) {
      const res = await call(query);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe(code);
    }
  });

  it("every section adds up to the total and leaves out future, voided and other people's expenses", async () => {
    const body = await (await call("?period=7d")).json();
    expect(body).toMatchObject({ period: "7d", month: null, totalCents: 5500, deltaCents: 4500, expenseCount: 3, frontedForOthersCents: 2000, spentWith: null });
    for (const section of ["categories", "categoryParts", "buckets", "heatmap", "whoCovered", "expenses"]) {
      expect(sum(body[section]), section).toBe(5500);
    }
    expect(body.expenses.map((e: { description: string }) => e.description)).toEqual(["Dinner", "Taxi", "Museum"]);
    expect(body.whoCovered.find((row: { isMe: boolean }) => row.isMe)).toMatchObject({ name: "You", cents: 3000 });
    expect(body.story.topCategory).toMatchObject({ name: "Food", cents: 3000, previousCents: 1000 });
    expect(body.story.sharedMost).toMatchObject({ name: "Maya", cents: 4500, count: 2 });
  });

  it("matches the web computation for every period", async () => {
    const entries = lib.myShareEntries(await data.getMyExpenses(ids.Me), ids.Me, "USD");
    const at = new Date(today + DAY / 2);
    for (const kind of ["7d", "30d", "month", "6m", "all"]) {
      const body = await (await call(`?period=${kind}`)).json();
      const web = lib.summarizeInsightsRange(entries, lib.parseInsightsSelection(kind, undefined, at), { type: "everyone" }, ids.Me, at);
      expect(body.totalCents, kind).toBe(web.totalCents);
      expect(body.deltaCents, kind).toBe(web.deltaCents);
      expect(body.buckets, kind).toEqual(web.buckets);
      expect(body.heatmap, kind).toEqual(web.heatmap);
      expect(body.categories, kind).toEqual(web.categories);
    }
    const month = await (await call("?period=month")).json();
    const old = await (await legacy(new Request("http://localhost/api/v1/insights", { headers: { authorization: `Bearer ${token}` } }))).json();
    expect(month.totalCents).toBe(old.totalCents);
  });

  it("filters by person or group and falls back to everyone", async () => {
    const all = await (await call("?period=7d")).json();
    expect(all.spentWithChoices.map((c: { value: string }) => c.value)).toEqual([`group:${groupId}`, `person:${ids.Maya}`, `person:${ids.Noah}`]);
    const maya = await (await call(`?period=7d&with=person:${ids.Maya}`)).json();
    expect(maya).toMatchObject({ spentWith: `person:${ids.Maya}`, totalCents: 4500 });
    const group = await (await call(`?period=7d&with=group:${groupId}`)).json();
    expect(group).toMatchObject({ totalCents: 1000, story: null });
    const stranger = await (await call(`?period=7d&with=person:${ids.Stranger}`)).json();
    expect(stranger).toMatchObject({ spentWith: null, totalCents: 5500 });
  });

  it("clamps a future month to this month", async () => {
    const body = await (await call("?period=month&month=2099-01")).json();
    expect(body.month).toBe(body.currentMonth);
  });
});
