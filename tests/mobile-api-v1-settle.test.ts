import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// Mobile settle-up contract: every open balance with one person, one
// payment across all of them, and paying in another currency. The
// numbers must be the ones the website's settle screen records.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

// A fixed quote, so no test depends on today's rates or the network.
vi.mock("../lib/live-rates", async (importActual) => {
  const actual = await importActual<typeof import("../lib/live-rates")>();
  const { STATIC_RATES } = await import("../lib/currency");
  return {
    ...actual,
    getRateQuote: vi.fn(async () => ({
      rates: { ...STATIC_RATES, "USD->EUR": 900_000 },
      live: true,
      liveCurrencies: ["EUR", "JPY"],
      source: "ECB via Frankfurter",
      date: "2026-12-24",
    })),
  };
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("mobile api v1 settle up (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, routes: Record<string, any>;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const ids: string[] = [];
  const groupIds: string[] = [];
  let meId = "", samId = "", strangerId = "", goaId = "", tokyoId = "";
  let meToken = "", samToken = "", strangerToken = "";

  const req = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
    new Request(`http://localhost${path}`, {
      method: init.method ?? "GET",
      headers: {
        "content-type": "application/json",
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const options = (personId: string, token?: string) =>
    routes.options(req(`/api/v1/settle/${personId}`, { token }), { params: Promise.resolve({ personId }) });
  const preview = (query: Record<string, string>, token = meToken) =>
    routes.preview(req(`/api/v1/settle/${samId}/preview?${new URLSearchParams(query)}`, { token }), {
      params: Promise.resolve({ personId: samId }),
    });
  const record = (body: Record<string, unknown>, token = meToken) =>
    routes.create(
      req("/api/v1/settlements", { method: "POST", token, body: { fromUserId: meId, toUserId: samId, ...body } }),
    );
  const setting = (liveCurrencyConversion: boolean) =>
    routes.patchMe(req("/api/v1/me", { method: "PATCH", token: meToken, body: { liveCurrencyConversion } }));
  const clearPayments = () => prisma.settlement.deleteMany({ where: { recordedById: { in: ids } } });

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    const auth = await import("../lib/auth-utils");
    routes = {
      options: (await import("../app/api/v1/settle/[personId]/route")).GET,
      preview: (await import("../app/api/v1/settle/[personId]/preview/route")).GET,
      create: (await import("../app/api/v1/settlements/route")).POST,
      confirm: (await import("../app/api/v1/settlements/[id]/confirm/route")).POST,
      patchMe: (await import("../app/api/v1/me/route")).PATCH,
      activity: (await import("../app/api/v1/activity/route")).GET,
      friend: (await import("../app/api/v1/friends/[id]/route")).GET,
      group: (await import("../app/api/v1/groups/[id]/route")).GET,
    };
    const mk = async (name: string) => {
      const u = await prisma.user.create({
        data: { name, email: `settle-${name.toLowerCase()}-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() },
      });
      ids.push(u.id);
      const token = auth.generateSessionToken();
      await prisma.session.create({
        data: { tokenHash: auth.hashToken(token), userId: u.id, expiresAt: auth.sessionExpiry() },
      });
      return [u.id, token];
    };
    [meId, meToken] = await mk("Me");
    [samId, samToken] = await mk("Sam");
    [strangerId, strangerToken] = await mk("Stranger");
    const [userAId, userBId] = meId < samId ? [meId, samId] : [samId, meId];
    await prisma.friendship.create({ data: { userAId, userBId, status: "ACCEPTED", requestedById: meId } });
    const mkGroup = async (name: string, baseCurrency: string) => {
      const g = await prisma.group.create({
        data: { name, baseCurrency, members: { create: [meId, samId].map((userId) => ({ userId, status: "MEMBER" })) } },
      });
      groupIds.push(g.id);
      return g.id;
    };
    goaId = await mkGroup("Goa", "USD");
    tokyoId = await mkGroup("Tokyo", "JPY");
    const paidBySam = (description: string, groupId: string | null, currency: string, myShare: number) =>
      prisma.expense.create({
        data: {
          description, groupId, currency, paidById: samId, amountInCents: myShare * 2, date: new Date(),
          splits: { create: [meId, samId].map((userId) => ({ userId, amountOwedInCents: myShare })) },
        },
      });
    // I owe Sam 50.00 outside groups, 40.00 in Goa and 3,000 yen in Tokyo.
    await paidBySam("Dinner", null, "USD", 5000);
    await paidBySam("Hotel", goaId, "USD", 4000);
    await paidBySam("Ramen", tokyoId, "JPY", 3000);
  }, 60_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.group.deleteMany({ where: { id: { in: groupIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60_000);

  it("lists each open balance in the currency it settles in", async () => {
    const body = await (await options(samId, meToken)).json();
    expect(body.scopes).toEqual([
      { groupId: null, label: "Outside groups", netCents: -5000, currency: "USD" },
      { groupId: goaId, label: "In Goa", netCents: -4000, currency: "USD" },
      { groupId: tokyoId, label: "In Tokyo", netCents: -3000, currency: "JPY" },
    ]);
    expect(body.everything.currency).toBe("USD");
    expect(body.everything.netCents).toBeLessThan(-9000);
    expect(body.pending).toEqual([]);
    expect(body.unsharedGroups).toBeNull();
    // The same money seen from the other side.
    const theirs = await (await options(meId, samToken)).json();
    expect(theirs.everything.netCents).toBe(-body.everything.netCents);
  });

  it("is closed to strangers, to yourself and without a session", async () => {
    expect((await options(samId)).status).toBe(401);
    expect((await options(samId, strangerToken)).status).toBe(404);
    expect((await options(meId, meToken)).status).toBe(404);
    expect((await preview({ amountCents: "100", currency: "USD", youPay: "true" }, strangerToken)).status).toBe(404);
    expect((await preview({ amountCents: "0", currency: "USD", youPay: "true" })).status).toBe(400);
    const everything = await record({ amountCents: 100, scope: "everything", fromUserId: strangerId }, strangerToken);
    expect(everything.status).toBe(400);
  });

  it("records one payment per balance, exactly as previewed, and clears them once confirmed", async () => {
    const before = await (await options(samId, meToken)).json();
    const amountCents = -before.everything.netCents;
    const shown = await (
      await preview({ amountCents: String(amountCents), currency: "USD", youPay: "true", scope: "everything" })
    ).json();
    expect(shown.remaining).toEqual([]);
    expect(shown.legs.reduce((a: number, l: { amountCents: number }) => a + l.amountCents, 0)).toBe(amountCents);

    const created = await record({ amountCents, currency: "USD", scope: "everything" });
    expect(created.status).toBe(201);
    const { settlement, settlements } = await created.json();
    const pick = (l: { groupId: string | null; amountCents: number }) => [l.groupId, l.amountCents];
    expect(settlements.map(pick)).toEqual(shown.legs.map(pick));
    expect(settlement.id).toBe(settlements[0].id);

    // Nothing moves until Sam agrees; the waiting payments are listed.
    const waiting = await (await options(samId, meToken)).json();
    expect(waiting.everything).toEqual(before.everything);
    expect(waiting.pending).toHaveLength(3);
    for (const s of settlements) {
      const ok = await routes.confirm(req(`/api/v1/settlements/${s.id}/confirm`, { method: "POST", token: samToken }), {
        params: Promise.resolve({ id: s.id }),
      });
      expect(ok.status).toBe(200);
    }
    const after = await (await options(samId, meToken)).json();
    expect(after.scopes.filter((s: { currency: string }) => s.currency === "USD")).toEqual([]);
    await clearPayments();
  }, 60_000);

  it("a part payment says what stays open", async () => {
    const shown = await (
      await preview({ amountCents: "4500", currency: "USD", youPay: "true", scope: "everything" })
    ).json();
    expect(shown.legs.map((l: { groupId: string | null; amountCents: number }) => [l.groupId, l.amountCents])).toEqual([
      [null, 4500],
    ]);
    expect(shown.remaining[0]).toEqual({ label: "Outside groups", netCents: -500 });
    expect(shown.remaining).toHaveLength(3);
  });

  it("pays in another currency only with the setting on, at the server's rate", async () => {
    const off = await record({ amountCents: 5000, currency: "USD", paidCurrency: "EUR" });
    expect(off.status).toBe(400);
    expect((await off.json()).error.code).toBe("conversion_off");
    expect(await prisma.settlement.count({ where: { recordedById: meId } })).toBe(0);

    const profile = await (await setting(true)).json();
    expect((profile.user ?? profile.profile ?? profile).liveCurrencyConversion).toBe(true);
    const shown = await (
      await preview({ amountCents: "5000", currency: "USD", youPay: "true", paidCurrency: "EUR" })
    ).json();
    expect(shown.paid).toMatchObject({
      currency: "EUR", amountCents: 4500, live: true, source: "ECB via Frankfurter", date: "2026-12-24",
    });

    // A rate sent by the client is ignored.
    const made = await record({ amountCents: 5000, currency: "USD", paidCurrency: "EUR", rateScaled: 1 });
    expect(made.status).toBe(201);
    const { settlement } = await made.json();
    expect(settlement).toMatchObject({ amountCents: 5000, currency: "USD", paidCurrency: "EUR", paidAmountCents: 4500 });
    const row = await prisma.settlement.findUnique({ where: { id: settlement.id } });
    expect(row).toMatchObject({ rateScaled: 900_000, rateSource: "ECB via Frankfurter", rateDate: "2026-12-24" });

    const same = await record({ amountCents: 100, currency: "USD", paidCurrency: "USD" });
    expect((await same.json()).settlement.paidCurrency).toBeNull();
    expect((await record({ amountCents: 100, currency: "USD", paidCurrency: "???" })).status).toBe(400);

    // The paid amounts of a split payment still add up to the whole.
    const split = await record({ amountCents: 9001, currency: "USD", scope: "everything", paidCurrency: "EUR" });
    const legs = (await split.json()).settlements;
    expect(legs.length).toBeGreaterThan(1);
    expect(legs.reduce((a: number, l: { paidAmountCents: number }) => a + l.paidAmountCents, 0)).toBe(8101);

    // Everywhere the app lists a payment says what changed hands.
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
    const friend = await (await routes.friend(req(`/api/v1/friends/${samId}`, { token: meToken }), ctx(samId))).json();
    const group = await (await routes.group(req(`/api/v1/groups/${goaId}`, { token: meToken }), ctx(goaId))).json();
    const feed = await (await routes.activity(req("/api/v1/activity", { token: meToken }))).json();
    expect(friend.timeline.find((r: { id: string }) => r.id === settlement.id).paidAmountCents).toBe(4500);
    expect(group.settlements[0].paidCurrency).toBe("EUR");
    expect(
      feed.activity.find((a: { id: string }) => a.id === settlement.id).data,
    ).toMatchObject({ paidCurrency: "EUR", paidAmountCents: 4500 });
    await clearPayments();
    expect((await (await setting(false)).json()).user?.liveCurrencyConversion ?? false).toBe(false);
  }, 60_000);

  it("keeps the ten-unconfirmed limit across a split payment", async () => {
    await prisma.settlement.createMany({
      data: Array.from({ length: 8 }, () => ({
        fromUserId: meId, toUserId: samId, amountInCents: 1, currency: "USD", status: "PENDING", recordedById: meId,
      })),
    });
    const res = await record({ amountCents: 9500, currency: "USD", scope: "everything" });
    expect(res.status).toBe(409);
    expect(await prisma.settlement.count({ where: { recordedById: meId } })).toBe(8);
    await clearPayments();
  });

  it("activity carries my own share of an expense", async () => {
    const feed = await (await routes.activity(req("/api/v1/activity", { token: meToken }))).json();
    const dinner = feed.activity.find((a: { data: { description?: string } }) => a.data.description === "Dinner");
    expect(dinner.data).toMatchObject({ amountCents: 10000, myShareCents: 5000 });
  });
});
