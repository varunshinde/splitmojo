import { requireAdmin } from "@/lib/admin";
import { getAdminOverview } from "@/lib/admin-stats";
import {
  getBlobUsage,
  getDeepSeekSummary,
  getDevDbStats,
  getNeonUsage,
  getResendUsage,
  getVercelUsage,
} from "@/lib/dev-dashboard";
import {
  buildVerdicts,
  daysToLimit,
  metricStatus,
  pctUsed,
  platformStatus,
  type PlatformUsage,
  type Status,
} from "@/lib/dev-dashboard-rules";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

/**
 * Developer usage dashboard: product metrics from our own database,
 * platform usage vs free-tier limits, and deterministic upgrade
 * verdicts from the scaling plan. Admin-only via requireAdmin()
 * (non-admins get a 404, like every admin page). All platform
 * tokens are server-only env vars; missing keys render a
 * "not connected" card instead of failing.
 */

const STATUS_STYLE: Record<Status, { dot: string; bar: string; label: string }> = {
  green: { dot: "bg-brand", bar: "bg-brand", label: "OK" },
  amber: { dot: "bg-amber-500", bar: "bg-amber-500", label: "Watch" },
  red: { dot: "bg-owe", bar: "bg-owe", label: "Upgrade now" },
  unknown: { dot: "bg-neutral-400", bar: "bg-neutral-400", label: "No data" },
};

function fmtBytes(bytes: number | null): string {
  if (bytes == null) return "unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function fmtNum(n: number): string {
  return n >= 100 ? Math.round(n).toLocaleString("en-US") : String(Math.round(n * 100) / 100);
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

const CONNECT_HINT: Record<string, string> = {
  vercel: "Set VERCEL_API_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID in Vercel env vars.",
  neon: "Set NEON_API_KEY and NEON_PROJECT_ID (plus NEON_ORG_ID for consumption history) in Vercel env vars.",
  resend: "Set RESEND_USAGE_API_KEY (full-access key) in Vercel env vars.",
  blob: "",
};

function PlatformCard({ usage, title, extra }: { usage: PlatformUsage; title: string; extra?: string }) {
  const status = platformStatus(usage);
  const style = STATUS_STYLE[status];
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-500">
          <span className={`h-2.5 w-2.5 rounded-full ${style.dot}`} aria-hidden />
          {usage.connected ? style.label : "Not connected"}
        </span>
      </div>
      {!usage.connected && (
        <p className="mt-2 text-sm text-neutral-500">{CONNECT_HINT[usage.platform]}</p>
      )}
      <div className="mt-3 space-y-3">
        {usage.metrics.map((m) => {
          const pct = pctUsed(m);
          const days = daysToLimit(m);
          return (
            <div key={m.key}>
              <div className="flex flex-wrap items-baseline justify-between gap-1 text-sm">
                <span className="text-neutral-600">{m.label}</span>
                <span className="font-medium text-ink">
                  {m.used != null ? fmtNum(m.used) : "?"}
                  {m.limit != null ? ` / ${fmtNum(m.limit)}` : ""} {m.unit}
                  {pct != null && <span className="text-neutral-500"> · {Math.round(pct)}%</span>}
                </span>
              </div>
              {pct != null && (
                <div
                  className="mt-1 h-2 overflow-hidden rounded-full bg-neutral-100"
                  role="progressbar"
                  aria-valuenow={Math.min(100, Math.round(pct))}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${m.label} ${Math.round(pct)} percent of limit`}
                >
                  <div
                    className={`h-full rounded-full ${STATUS_STYLE[metricStatus(m)].bar}`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
              )}
              {days != null && days > 0 && pct != null && pct >= 40 && (
                <div className="mt-0.5 text-xs text-neutral-500">
                  At the current pace, the limit lands in about {days} days.
                </div>
              )}
            </div>
          );
        })}
      </div>
      {extra && <p className="mt-3 text-xs text-neutral-500">{extra}</p>}
      {usage.note && <p className="mt-2 text-xs text-neutral-500">{usage.note}</p>}
    </Card>
  );
}

export default async function AdminDevPage() {
  await requireAdmin();
  const [overview, db] = await Promise.all([getAdminOverview(), getDevDbStats()]);
  const [vercel, neon, resend] = await Promise.all([
    getVercelUsage(),
    getNeonUsage(db.dbSizeBytes),
    getResendUsage(),
  ]);
  const blob = getBlobUsage(db.receiptsBytes, db.receiptsCount);
  const platforms = [vercel, neon, resend, blob];
  const verdicts = buildVerdicts(platforms, overview.users.total);
  const summary = await getDeepSeekSummary(verdicts, {
    totalUsers: overview.users.total,
    newUsers30d: overview.users.new30d,
    activeUsers30d: overview.active.actors30d,
    expenses30d: overview.expenses.new30d,
    settlements30d: db.settlements30d,
  });

  const vercelExtra = vercel.latestDeployment
    ? `Latest production deployment: ${vercel.latestDeployment.state}, ${vercel.latestDeployment.createdAt.slice(0, 16).replace("T", " ")} UTC.`
    : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-ink">Developer dashboard</h2>
        <p className="text-sm text-neutral-500">
          Usage vs free-tier limits and upgrade verdicts from the scaling plan. Amber at 70%, red at
          90% — upgrade before the pause/suspend cliff, not after.
        </p>
      </div>

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink">Upgrade verdicts</h2>
        <ul className="space-y-3">
          {verdicts.map((v, i) => (
            <li key={i} className="flex gap-2.5">
              <span
                className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_STYLE[v.status].dot}`}
                aria-hidden
              />
              <div>
                <div className="text-sm font-medium text-ink">{v.headline}</div>
                <div className="text-sm text-neutral-500">{v.detail}</div>
              </div>
            </li>
          ))}
        </ul>
        {summary && (
          <div className="mt-4 rounded-xl bg-brand-light p-3">
            <div className="text-xs font-medium uppercase tracking-wide text-neutral-500">
              Summary
            </div>
            <p className="mt-1 text-sm text-ink">{summary}</p>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total users" value={String(overview.users.total)} sub={`+${overview.users.new7d} in 7 days · +${overview.users.new30d} in 30 days`} />
        <StatCard label="Active users (30d)" value={String(overview.active.actors30d)} sub="distinct actors in activity feed (proxy)" />
        <StatCard label="Expenses" value={String(overview.expenses.total)} sub={`+${overview.expenses.new30d} in 30 days`} />
        <StatCard label="Groups" value={String(overview.groups.total)} sub={`${overview.friendships.total} friendships`} />
        <StatCard label="Settlements (30d)" value={String(db.settlements30d)} sub={`${overview.settlements.total} all time`} />
        <StatCard label="Live sessions" value={String(overview.sessions.live)} />
        <StatCard label="Database size" value={fmtBytes(db.dbSizeBytes)} sub="this database, measured directly" />
        <StatCard label="Receipts" value={String(db.receiptsCount)} sub={fmtBytes(db.receiptsBytes)} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <PlatformCard usage={vercel} title="Vercel (Hobby free limits)" extra={vercelExtra} />
        <PlatformCard usage={neon} title="Neon (Free limits)" />
        <PlatformCard usage={resend} title="Resend (Free limits)" />
        <PlatformCard usage={blob} title="Receipt storage / Blob (Free limit)" />
      </div>

      {db.topTables.length > 0 && (
        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold text-ink">Largest tables</h2>
          <ul className="space-y-1 text-sm">
            {db.topTables.map((t) => (
              <li key={t.name} className="flex justify-between gap-2">
                <span className="text-neutral-600">{t.name}</span>
                <span className="font-medium text-ink">{fmtBytes(t.bytes)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="text-xs text-neutral-500">
        Platform data caches for 5 minutes. History/trend storage is planned as v2; projections use
        the current period pace.
      </p>
    </div>
  );
}
