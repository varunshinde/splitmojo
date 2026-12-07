import { prisma } from "./db";
import { countUnclaimedSignups } from "./cleanup";

/**
 * Aggregate queries for the admin overview. Everything here is read-only.
 * Time series are grouped by database day (UTC) and zero-filled in JS so
 * charts show quiet days honestly instead of skipping them.
 */

export interface AdminOverview {
  users: { total: number; new7d: number; new30d: number; verified: number; placeholders: number; admins: number; suspended: number; pro: number };
  groups: { total: number };
  expenses: { total: number; new30d: number; voided: number };
  settlements: { total: number };
  friendships: { total: number };
  sessions: { live: number };
  logins: { ok24h: number; fail24h: number; fail7d: number };
  active: { actors7d: number; actors30d: number };
  storageBytes: number;
  volumeByCurrency: { currency: string; cents: number; count: number }[];
  topFailingIps: { ip: string; fails: number }[];
  daily: { day: string; signups: number; expenses: number }[];
  recentSignups: { id: string; name: string; email: string; createdAt: Date; emailVerifiedAt: Date | null; isPlaceholder: boolean }[];
  geo: {
    signupsByCountry: { country: string; count: number }[];
    activeByCountry: { country: string; count: number }[];
    topCities: { city: string; region: string; country: string; count: number }[];
    unclaimedSignups: number;
    openFeedback: number;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const now = Date.now();
  const since24h = new Date(now - DAY_MS);
  const since7d = new Date(now - 7 * DAY_MS);
  const since30d = new Date(now - 30 * DAY_MS);

  const [
    usersTotal, usersNew7, usersNew30, verified, placeholders, admins, suspended, pro,
    groupsTotal, expensesTotal, expensesNew30, expensesVoided, settlementsTotal,
    friendshipsTotal, liveSessions, ok24h, fail24h, fail7d, storage,
    volume, failIps, actors7, actors30, recentSignups, signupRows, expenseRows,
    signupsByCountryRaw, activeByCountryRaw, topCitiesRaw, unclaimedSignups, openFeedback,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: since7d } } }),
    prisma.user.count({ where: { createdAt: { gte: since30d } } }),
    prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
    prisma.user.count({ where: { isPlaceholder: true } }),
    prisma.user.count({ where: { isAdmin: true } }),
    prisma.user.count({ where: { isSuspended: true } }),
    prisma.user.count({ where: { isPro: true } }),
    prisma.group.count(),
    prisma.expense.count({ where: { voidedAt: null } }),
    prisma.expense.count({ where: { voidedAt: null, createdAt: { gte: since30d } } }),
    prisma.expense.count({ where: { voidedAt: { not: null } } }),
    prisma.settlement.count(),
    prisma.friendship.count(),
    prisma.session.count({ where: { expiresAt: { gt: new Date() } } }),
    prisma.loginAttempt.count({ where: { kind: "login", succeeded: true, createdAt: { gte: since24h } } }),
    prisma.loginAttempt.count({ where: { kind: "login", succeeded: false, createdAt: { gte: since24h } } }),
    prisma.loginAttempt.count({ where: { kind: "login", succeeded: false, createdAt: { gte: since7d } } }),
    prisma.user.aggregate({ _sum: { receiptStorageUsedBytes: true } }),
    prisma.expense.groupBy({
      by: ["currency"],
      where: { voidedAt: null },
      _sum: { amountInCents: true },
      _count: { _all: true },
      orderBy: { _sum: { amountInCents: "desc" } },
      take: 6,
    }),
    prisma.loginAttempt.groupBy({
      by: ["ip"],
      where: { kind: "login", succeeded: false, createdAt: { gte: since7d } },
      _count: { _all: true },
      orderBy: { _count: { ip: "desc" } },
      take: 5,
    }),
    prisma.activity.findMany({ where: { createdAt: { gte: since7d }, userId: { not: null } }, select: { userId: true }, distinct: ["userId"] }),
    prisma.activity.findMany({ where: { createdAt: { gte: since30d }, userId: { not: null } }, select: { userId: true }, distinct: ["userId"] }),
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, name: true, email: true, createdAt: true, emailVerifiedAt: true, isPlaceholder: true },
    }),
    prisma.$queryRaw<{ day: string; count: number }[]>`
      SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
      FROM "User" WHERE "createdAt" >= ${since30d} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ day: string; count: number }[]>`
      SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
      FROM "Expense" WHERE "createdAt" >= ${since30d} AND "voidedAt" IS NULL GROUP BY 1 ORDER BY 1`,
    prisma.user.groupBy({
      by: ["signupCountry"],
      where: { signupCountry: { notIn: ["", "Unknown"] } },
      _count: { _all: true },
      orderBy: { _count: { signupCountry: "desc" } },
      take: 10,
    }),
    prisma.user.groupBy({
      by: ["lastLoginCountry"],
      where: { lastLoginAt: { gte: since30d }, lastLoginCountry: { notIn: ["", "Unknown"] } },
      _count: { _all: true },
      orderBy: { _count: { lastLoginCountry: "desc" } },
      take: 10,
    }),
    prisma.user.groupBy({
      by: ["lastLoginCity", "lastLoginRegion", "lastLoginCountry"],
      where: { lastLoginAt: { gte: since30d }, lastLoginCity: { notIn: ["", "Unknown"] } },
      _count: { _all: true },
      orderBy: { _count: { lastLoginCity: "desc" } },
      take: 10,
    }),
    countUnclaimedSignups(),
    prisma.feedback.count({ where: { status: "OPEN" } }),
  ]);

  const signupByDay = new Map(signupRows.map((r) => [r.day, Number(r.count)]));
  const expenseByDay = new Map(expenseRows.map((r) => [r.day, Number(r.count)]));
  const daily: AdminOverview["daily"] = [];
  for (let i = 29; i >= 0; i--) {
    const key = dayKey(new Date(now - i * DAY_MS));
    daily.push({ day: key, signups: signupByDay.get(key) ?? 0, expenses: expenseByDay.get(key) ?? 0 });
  }

  return {
    users: { total: usersTotal, new7d: usersNew7, new30d: usersNew30, verified, placeholders, admins, suspended, pro },
    groups: { total: groupsTotal },
    expenses: { total: expensesTotal, new30d: expensesNew30, voided: expensesVoided },
    settlements: { total: settlementsTotal },
    friendships: { total: friendshipsTotal },
    sessions: { live: liveSessions },
    logins: { ok24h, fail24h, fail7d },
    active: { actors7d: actors7.length, actors30d: actors30.length },
    storageBytes: Number(storage._sum.receiptStorageUsedBytes ?? 0),
    volumeByCurrency: volume.map((v) => ({ currency: v.currency, cents: v._sum.amountInCents ?? 0, count: v._count._all })),
    topFailingIps: failIps.map((f) => ({ ip: f.ip, fails: f._count._all })),
    daily,
    recentSignups,
    geo: {
      signupsByCountry: signupsByCountryRaw.map((r) => ({ country: r.signupCountry, count: r._count._all })),
      activeByCountry: activeByCountryRaw.map((r) => ({ country: r.lastLoginCountry, count: r._count._all })),
      topCities: topCitiesRaw.map((r) => ({ city: r.lastLoginCity, region: r.lastLoginRegion, country: r.lastLoginCountry, count: r._count._all })),
      unclaimedSignups,
      openFeedback,
    },
  };
}
