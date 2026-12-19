import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getAdminOverview } from "@/lib/admin-stats";
import { runCleanupForm } from "./actions";
import { DailyActivityChart } from "@/components/AdminCharts";
import { Card, BalanceText } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-neutral-500">{sub}</div>}
    </Card>
  );
}

export default async function AdminOverviewPage() {
  await requireAdmin();
  const o = await getAdminOverview();

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Users" value={String(o.users.total)} sub={`+${o.users.new7d} in 7 days · +${o.users.new30d} in 30 days`} />
        <StatCard label="Active users (30d)" value={String(o.active.actors30d)} sub={`${o.active.actors7d} active in the last 7 days`} />
        <StatCard label="Groups" value={String(o.groups.total)} sub={`${o.friendships.total} friendships`} />
        <StatCard label="Expenses" value={String(o.expenses.total)} sub={`+${o.expenses.new30d} in 30 days · ${o.expenses.voided} voided`} />
        <StatCard label="Settlements" value={String(o.settlements.total)} />
        <StatCard label="Live sessions" value={String(o.sessions.live)} />
        <StatCard label="Receipt storage" value={fmtBytes(o.storageBytes)} sub="across all accounts" />
        <StatCard
          label="Failed logins (24h)"
          value={String(o.logins.fail24h)}
          sub={`${o.logins.ok24h} succeeded · ${o.logins.fail7d} failed in 7 days`}
        />
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-neutral-600">{o.users.verified} verified emails</span>
        <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-neutral-600">{o.users.placeholders} invite placeholders</span>
        <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-neutral-600">{o.users.pro} Pro accounts</span>
        <span className="rounded-full bg-neutral-100 px-2.5 py-1 text-neutral-600">{o.users.admins} admin{o.users.admins === 1 ? "" : "s"}</span>
        <span className={`rounded-full px-2.5 py-1 ${o.users.suspended > 0 ? "bg-red-100 text-red-700" : "bg-neutral-100 text-neutral-600"}`}>
          {o.users.suspended} suspended
        </span>
      </div>

      <Card className="p-4">
        <h2 className="mb-2 text-sm font-semibold text-ink">Signups &amp; expenses — last 30 days</h2>
        <DailyActivityChart data={o.daily} />
      </Card>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Recent signups</h2>
          <ul className="divide-y divide-neutral-100">
            {o.recentSignups.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link href={`/admin/users/${u.id}`} className="block truncate text-sm font-medium text-brand-dark hover:underline">
                    {u.name}
                  </Link>
                  <div className="truncate text-xs text-neutral-500">{u.email}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-xs text-neutral-500">{u.createdAt.toISOString().slice(0, 10)} UTC</div>
                  <div className="text-xs">
                    {u.isPlaceholder ? (
                      <span className="text-amber-600">placeholder</span>
                    ) : u.emailVerifiedAt ? (
                      <span className="text-emerald-600">verified</span>
                    ) : (
                      <span className="text-neutral-400">unverified</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
            {o.recentSignups.length === 0 && <li className="py-2 text-sm text-neutral-500">No users yet.</li>}
          </ul>
        </Card>

        <div className="space-y-3">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink">Expense volume by currency</h2>
            <ul className="space-y-2">
              {o.volumeByCurrency.map((v) => (
                <li key={v.currency} className="flex items-center justify-between text-sm">
                  <span className="text-neutral-600">{v.currency} · {v.count} expenses</span>
                  <BalanceText cents={v.cents} currency={v.currency} className="font-medium" />
                </li>
              ))}
              {o.volumeByCurrency.length === 0 && <li className="text-sm text-neutral-500">No expenses yet.</li>}
            </ul>
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink">Top failing IPs (7 days)</h2>
            <ul className="space-y-2">
              {o.topFailingIps.map((f) => (
                <li key={f.ip} className="flex items-center justify-between text-sm">
                  <span className="font-mono text-xs text-neutral-600">{f.ip}</span>
                  <span className={f.fails >= 20 ? "font-semibold text-red-700" : "text-neutral-600"}>{f.fails} failures</span>
                </li>
              ))}
              {o.topFailingIps.length === 0 && <li className="text-sm text-neutral-500">No failed logins this week.</li>}
            </ul>
            <Link href="/admin/security" className="mt-3 inline-block text-sm text-brand-dark hover:underline">
              Open the security view →
            </Link>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Signups by country</h2>
          <ul className="space-y-2">
            {o.geo.signupsByCountry.map((r) => (
              <li key={r.country} className="flex items-center justify-between text-sm">
                <span className="text-neutral-600">{r.country}</span>
                <span className="font-medium">{r.count} users</span>
              </li>
            ))}
            {o.geo.signupsByCountry.length === 0 && <li className="text-sm text-neutral-500">No geo data yet — it fills in as people sign up.</li>}
          </ul>
          <h2 className="mb-3 mt-5 text-sm font-semibold text-ink">Active last 30 days, by last-login country</h2>
          <ul className="space-y-2">
            {o.geo.activeByCountry.map((r) => (
              <li key={r.country} className="flex items-center justify-between text-sm">
                <span className="text-neutral-600">{r.country}</span>
                <span className="font-medium">{r.count} users</span>
              </li>
            ))}
            {o.geo.activeByCountry.length === 0 && <li className="text-sm text-neutral-500">No logins stamped yet.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Top cities (last login, 30d)</h2>
          <ul className="space-y-2">
            {o.geo.topCities.map((r) => (
              <li key={`${r.city}-${r.region}-${r.country}`} className="flex items-center justify-between text-sm">
                <span className="text-neutral-600">{r.city}, {r.region} · {r.country}</span>
                <span className="font-medium">{r.count}</span>
              </li>
            ))}
            {o.geo.topCities.length === 0 && <li className="text-sm text-neutral-500">No city data yet.</li>}
          </ul>
          <p className="mt-3 text-xs text-neutral-400">Filter the user list by country from the Users tab to narrow any of this down.</p>
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">Database hygiene</h2>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between">
              <span className="text-neutral-600">Unclaimed bogus-style signups</span>
              <span className={o.geo.unclaimedSignups > 0 ? "font-semibold text-amber-600" : "font-medium"}>{o.geo.unclaimedSignups}</span>
            </li>
            <li className="flex items-center justify-between">
              <span className="text-neutral-600">Open feedback</span>
              <span className="font-medium">{o.geo.openFeedback}</span>
            </li>
          </ul>
          <p className="mt-3 text-xs text-neutral-400">
            A nightly cleanup deletes unclaimed signups older than 7 days (never anyone with expenses, friends, or groups) and prunes login attempts older than 90 days.
          </p>
          <form action={runCleanupForm} className="mt-3">
            <button type="submit" className="text-sm font-medium text-brand-dark hover:underline">Run cleanup now →</button>
          </form>
          <Link href="/admin/feedback" className="mt-2 inline-block text-sm text-brand-dark hover:underline">
            Open the feedback inbox →
          </Link>
        </Card>
      </div>
    </div>
  );
}
