import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

function dt(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** Security view: sign-in attempts, failure patterns, and trust inventory. */
export default async function AdminSecurityPage() {
  await requireAdmin();
  const now = Date.now();
  const since24h = new Date(now - 24 * 60 * 60 * 1000);
  const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);

  const [
    ok24h, fail24h, signups7d, deviceCodes7d, resets7d,
    recentFailures, topEmails, topIps, pendingChallenges, trustedDevices, liveSessions,
  ] = await Promise.all([
    prisma.loginAttempt.count({ where: { kind: "login", succeeded: true, createdAt: { gte: since24h } } }),
    prisma.loginAttempt.count({ where: { kind: "login", succeeded: false, createdAt: { gte: since24h } } }),
    prisma.loginAttempt.count({ where: { kind: "signup", createdAt: { gte: since7d } } }),
    prisma.loginAttempt.count({ where: { kind: "device_code", createdAt: { gte: since7d } } }),
    prisma.loginAttempt.count({ where: { kind: "password_reset", createdAt: { gte: since7d } } }),
    prisma.loginAttempt.findMany({
      where: { kind: "login", succeeded: false },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.loginAttempt.groupBy({
      by: ["email"],
      where: { kind: "login", succeeded: false, createdAt: { gte: since7d } },
      _count: { _all: true },
      orderBy: { _count: { email: "desc" } },
      take: 8,
    }),
    prisma.loginAttempt.groupBy({
      by: ["ip"],
      where: { kind: "login", succeeded: false, createdAt: { gte: since7d } },
      _count: { _all: true },
      orderBy: { _count: { ip: "desc" } },
      take: 8,
    }),
    prisma.loginChallenge.count({ where: { usedAt: null, expiresAt: { gt: new Date() } } }),
    prisma.trustedDevice.count(),
    prisma.session.count({ where: { expiresAt: { gt: new Date() } } }),
  ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">Logins OK (24h)</div>
          <div className="mt-1 text-2xl font-bold text-ink">{ok24h}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">Logins failed (24h)</div>
          <div className={`mt-1 text-2xl font-bold ${fail24h > 0 ? "text-red-600" : "text-ink"}`}>{fail24h}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">Pending sign-in codes</div>
          <div className="mt-1 text-2xl font-bold text-ink">{pendingChallenges}</div>
          <div className="mt-0.5 text-xs text-neutral-500">{liveSessions} live sessions</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">Trusted devices</div>
          <div className="mt-1 text-2xl font-bold text-ink">{trustedDevices}</div>
          <div className="mt-0.5 text-xs text-neutral-500">
            {deviceCodes7d} device codes · {resets7d} password resets · {signups7d} signups (7d)
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Most-targeted emails (failed logins, 7d)</h2>
          <ul className="space-y-2 text-sm">
            {topEmails.map((t) => (
              <li key={t.email} className="flex items-center justify-between">
                <span className="truncate text-neutral-700">{t.email}</span>
                <span className={t._count._all >= 20 ? "font-semibold text-red-600" : "text-neutral-600"}>{t._count._all}</span>
              </li>
            ))}
            {topEmails.length === 0 && <li className="text-neutral-500">No failed logins this week.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Top failing IPs (7d)</h2>
          <ul className="space-y-2 text-sm">
            {topIps.map((t) => (
              <li key={t.ip} className="flex items-center justify-between">
                <span className="font-mono text-xs text-neutral-700">{t.ip}</span>
                <span className={t._count._all >= 20 ? "font-semibold text-red-600" : "text-neutral-600"}>{t._count._all}</span>
              </li>
            ))}
            {topIps.length === 0 && <li className="text-neutral-500">No failed logins this week.</li>}
          </ul>
        </Card>
      </div>

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink">Most recent failed logins</h2>
        <ul className="divide-y divide-neutral-100 text-sm">
          {recentFailures.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate text-neutral-700">{a.email}</span>
              <span className="shrink-0 text-xs text-neutral-500">{a.ip} · {dt(a.createdAt)}</span>
            </li>
          ))}
          {recentFailures.length === 0 && <li className="py-2 text-neutral-500">No failed logins recorded.</li>}
        </ul>
      </Card>
    </div>
  );
}
