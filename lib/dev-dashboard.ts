import { prisma } from "./db";
import {
  FREE_LIMITS,
  type PlatformUsage,
  type UsageMetric,
  type Verdict,
} from "./dev-dashboard-rules";

/**
 * Server-only data for /admin/dev. Platform tokens come from env and
 * never reach the client; every fetcher degrades to "not connected"
 * or a sanitized note instead of throwing. Fetches are cached in
 * memory for 5 minutes (DeepSeek summary 1 hour) so page loads do
 * not hammer platform APIs or burn AI cost.
 */

const GB = 1_000_000_000;

interface CacheEntry<T> {
  at: number;
  value: T;
}
const cache = new Map<string, CacheEntry<unknown>>();

async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchJson(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Days elapsed in the current UTC calendar month (min 1). */
function monthElapsedDays(now = new Date()): number {
  return Math.max(1, now.getUTCDate());
}

/* ---------------------------------- DB ---------------------------------- */

export interface DevDbStats {
  settlements30d: number;
  dbSizeBytes: number | null;
  topTables: { name: string; bytes: number }[];
  receiptsCount: number;
  receiptsBytes: number;
}

export async function getDevDbStats(): Promise<DevDbStats> {
  const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [settlements30d, sizeRows, tableRows, receipts] = await Promise.all([
    prisma.settlement.count({ where: { createdAt: { gte: since30d } } }),
    prisma
      .$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`
      .catch(() => [] as { bytes: bigint }[]),
    prisma
      .$queryRaw<{ name: string; bytes: bigint }[]>`
        SELECT relname::text AS name, pg_total_relation_size(relid) AS bytes
        FROM pg_catalog.pg_statio_user_tables
        ORDER BY pg_total_relation_size(relid) DESC LIMIT 5`
      .catch(() => [] as { name: string; bytes: bigint }[]),
    prisma.receipt.aggregate({ _count: { _all: true }, _sum: { fileSizeBytes: true } }),
  ]);
  return {
    settlements30d,
    dbSizeBytes: sizeRows[0] ? Number(sizeRows[0].bytes) : null,
    topTables: tableRows.map((r) => ({ name: r.name, bytes: Number(r.bytes) })),
    receiptsCount: receipts._count._all,
    receiptsBytes: Number(receipts._sum.fileSizeBytes ?? 0),
  };
}

/* -------------------------------- Vercel -------------------------------- */

export interface VercelCard extends PlatformUsage {
  latestDeployment: { state: string; createdAt: string; url: string | null } | null;
  dashboardUrl: string;
}

export async function getVercelUsage(): Promise<VercelCard> {
  const base: VercelCard = {
    platform: "vercel",
    connected: false,
    metrics: [],
    latestDeployment: null,
    dashboardUrl: "https://vercel.com/dashboard",
  };
  const token = process.env.VERCEL_API_TOKEN;
  const teamId = process.env.VERCEL_TEAM_ID;
  const projectId = process.env.VERCEL_PROJECT_ID;
  if (!token || !teamId || !projectId) return base;

  return cached("vercel", 5 * 60_000, async () => {
    const card: VercelCard = { ...base, connected: true };
    const [usage, deployments] = await Promise.all([
      fetchJson(`https://api.vercel.com/v2/usage?teamId=${encodeURIComponent(teamId)}`, token),
      fetchJson(
        `https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(projectId)}&teamId=${encodeURIComponent(teamId)}&target=production&limit=1`,
        token,
      ),
    ]);

    const dep = (deployments.body?.deployments as Record<string, unknown>[] | undefined)?.[0];
    if (dep) {
      card.latestDeployment = {
        state: String(dep.readyState ?? dep.state ?? "unknown"),
        createdAt: new Date(Number(dep.createdAt ?? dep.created ?? 0)).toISOString(),
        url: typeof dep.url === "string" ? `https://${dep.url}` : null,
      };
    }

    // Usage shape varies by plan/API version; only surface numbers we
    // can actually read, never fabricate.
    const u = usage.ok ? usage.body : null;
    const fn = (u?.functions ?? u?.serverlessFunctionExecution ?? null) as
      | Record<string, unknown>
      | null;
    const invocations = num(fn?.invocations) ?? num(u?.invocations);
    const cpuMs = num(fn?.activeCpuDurationMs) ?? num(fn?.activeCpuMs);
    const bandwidth = num((u?.bandwidth as Record<string, unknown> | undefined)?.total) ?? num(u?.bandwidthBytes);
    const elapsed = monthElapsedDays();
    const metrics: UsageMetric[] = [];
    if (invocations != null)
      metrics.push({ key: "invocations", label: "Function invocations", used: invocations, limit: FREE_LIMITS.vercel.invocations, unit: "invocations/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
    if (cpuMs != null)
      metrics.push({ key: "cpu", label: "Active CPU", used: cpuMs / 3_600_000, limit: FREE_LIMITS.vercel.cpuHours, unit: "CPU-hours/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
    if (bandwidth != null)
      metrics.push({ key: "transfer", label: "Data transfer", used: bandwidth / GB, limit: FREE_LIMITS.vercel.transferGb, unit: "GB/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
    card.metrics = metrics;
    if (metrics.length === 0) {
      card.note =
        "Usage API unavailable for this token/plan; deployment status below is live. Check usage in the Vercel dashboard (Usage tab) against Hobby limits: 1M invocations, 4 CPU-hours, 100 GB transfer.";
    }
    return card;
  });
}

/* --------------------------------- Neon --------------------------------- */

export async function getNeonUsage(dbSizeBytes: number | null): Promise<PlatformUsage> {
  const key = process.env.NEON_API_KEY;
  const projectId = process.env.NEON_PROJECT_ID;
  const orgId = process.env.NEON_ORG_ID;
  const storageMetric: UsageMetric = {
    key: "storage",
    label: "Database size (this DB)",
    used: dbSizeBytes != null ? dbSizeBytes / GB : null,
    limit: FREE_LIMITS.neon.storageGb,
    unit: "GB",
  };
  if (!key || !projectId) {
    return { platform: "neon", connected: false, metrics: [storageMetric] };
  }

  return cached("neon", 5 * 60_000, async () => {
    const metrics: UsageMetric[] = [storageMetric];
    const elapsed = monthElapsedDays();

    // Project detail works on Free and carries current-period totals.
    const proj = await fetchJson(
      `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}`,
      key,
    );
    const p = (proj.body?.project ?? null) as Record<string, unknown> | null;
    const cuSeconds = num(p?.compute_time_seconds);
    const transferBytes = num(p?.data_transfer_bytes);
    if (cuSeconds != null)
      metrics.push({ key: "cu", label: "Compute", used: cuSeconds / 3600, limit: FREE_LIMITS.neon.cuHours, unit: "CU-hours/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
    if (transferBytes != null)
      metrics.push({ key: "egress", label: "Egress", used: transferBytes / GB, limit: FREE_LIMITS.neon.egressGb, unit: "GB/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });

    // Consumption history needs Launch+; on Free it 403s. Only used to
    // fill gaps the project detail did not cover.
    if (orgId && (cuSeconds == null || transferBytes == null)) {
      const now = new Date();
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const to = now.toISOString();
      const qs = new URLSearchParams({
        org_id: orgId,
        from,
        to,
        granularity: "monthly",
        metrics: "compute_unit_seconds,public_network_transfer_bytes",
        project_ids: projectId,
        limit: "1",
      });
      const cons = await fetchJson(
        `https://console.neon.tech/api/v2/consumption_history/v2/projects?${qs}`,
        key,
      );
      const projects = cons.body?.projects as Record<string, unknown>[] | undefined;
      const periods = projects?.[0]?.periods as Record<string, unknown>[] | undefined;
      let cuSec = 0;
      let egress = 0;
      let seen = false;
      for (const period of periods ?? []) {
        for (const entry of (period.consumption as Record<string, unknown>[] | undefined) ?? []) {
          seen = true;
          cuSec += num(entry.compute_unit_seconds) ?? 0;
          egress += num(entry.public_network_transfer_bytes) ?? 0;
        }
      }
      if (seen && cuSeconds == null)
        metrics.push({ key: "cu", label: "Compute", used: cuSec / 3600, limit: FREE_LIMITS.neon.cuHours, unit: "CU-hours/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
      if (seen && transferBytes == null)
        metrics.push({ key: "egress", label: "Egress", used: egress / GB, limit: FREE_LIMITS.neon.egressGb, unit: "GB/mo", periodDaysElapsed: elapsed, periodDaysTotal: 30 });
    }

    const note =
      metrics.length === 1
        ? "Connected, but the API returned no compute/egress totals (consumption history needs a Launch plan). Database size above is measured directly."
        : undefined;
    return { platform: "neon", connected: true, metrics, note };
  });
}

/* -------------------------------- Resend -------------------------------- */

export async function getResendUsage(): Promise<PlatformUsage> {
  const key = process.env.RESEND_USAGE_API_KEY;
  if (!key) return { platform: "resend", connected: false, metrics: [] };

  return cached("resend", 5 * 60_000, async () => {
    const res = await fetchJson("https://api.resend.com/usage", key);
    if (!res.ok || !res.body) {
      return {
        platform: "resend" as const,
        connected: true,
        metrics: [],
        note:
          res.status === 401 || res.status === 403
            ? "Key rejected: the usage endpoint needs a full-access API key, not a sending-only key."
            : "Usage API did not respond; check the Resend dashboard.",
      };
    }
    const emails = (res.body.emails ?? {}) as Record<string, Record<string, unknown>>;
    const daily = emails.daily ?? {};
    const monthly = emails.monthly ?? {};
    const metrics: UsageMetric[] = [
      {
        key: "daily",
        label: "Emails today",
        used: num(daily.used),
        limit: num(daily.limit) ?? FREE_LIMITS.resend.daily,
        unit: "emails/day",
      },
      {
        key: "monthly",
        label: "Emails this month",
        used: num(monthly.used),
        limit: num(monthly.limit) ?? FREE_LIMITS.resend.monthly,
        unit: "emails/mo",
        periodDaysElapsed: monthElapsedDays(),
        periodDaysTotal: 30,
      },
    ];
    const resets = [daily.resets_at, monthly.resets_at]
      .filter((v): v is string => typeof v === "string")
      .map((v) => new Date(v).toISOString().slice(0, 16).replace("T", " ") + " UTC");
    return {
      platform: "resend" as const,
      connected: true,
      metrics,
      note: resets.length ? `Resets: daily/monthly at ${resets.join(" / ")}.` : undefined,
    };
  });
}

/* --------------------------------- Blob --------------------------------- */

export function getBlobUsage(receiptsBytes: number, receiptsCount: number): PlatformUsage {
  return {
    platform: "blob",
    connected: true,
    metrics: [
      {
        key: "storage",
        label: "Receipt storage",
        used: receiptsBytes / GB,
        limit: FREE_LIMITS.blob.storageGb,
        unit: "GB",
      },
    ],
    note: `${receiptsCount} receipt files measured from database metadata.`,
  };
}

/* ------------------------------- DeepSeek ------------------------------- */

/**
 * Optional plain-language summary. Only when DEEPSEEK_API_KEY is set;
 * any failure hides the section. Cached 1 hour. The key and the raw
 * metrics payload never reach the client beyond the rendered text.
 */
export async function getDeepSeekSummary(
  verdicts: Verdict[],
  totals: Record<string, number>,
): Promise<string | null> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  return cached("deepseek", 60 * 60_000, async () => {
    try {
      const res = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          model: "deepseek-chat",
          max_tokens: 300,
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content:
                "You summarize infrastructure usage for a solo founder. 3-5 sentences, plain language, cost-first. Say what to upgrade, what to ignore, and the single most important watch item. No markdown headings.",
            },
            {
              role: "user",
              content: JSON.stringify({ totals, verdicts }),
            },
          ],
        }),
      });
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as {
        choices?: { message?: { content?: string } }[];
      } | null;
      const text = body?.choices?.[0]?.message?.content?.trim();
      return text ? text.slice(0, 2000) : null;
    } catch {
      return null;
    }
  });
}
