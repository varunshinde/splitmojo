/**
 * Upgrade-intelligence rules for /admin/dev. Pure functions, no I/O.
 *
 * Encodes the cost-first scaling plan: stay on the cheapest tier that
 * cannot pause/suspend under us; upgrade on measured triggers.
 * Thresholds: amber at 70% of a free-tier limit (plan alert point),
 * red at 90% (upgrade now, before the pause/suspend cliff).
 */

export type PlatformId = "vercel" | "neon" | "resend" | "blob";
export type Status = "green" | "amber" | "red" | "unknown";

export interface UsageMetric {
  key: string;
  label: string;
  /** Amount used in the current period, in `unit`. Null = no data. */
  used: number | null;
  /** Free-tier (or current-plan) limit in `unit`. Null = uncapped. */
  limit: number | null;
  unit: string;
  /** Days elapsed in the period `used` covers, for projection. */
  periodDaysElapsed?: number;
  /** Total days in the period. */
  periodDaysTotal?: number;
}

export interface PlatformUsage {
  platform: PlatformId;
  connected: boolean;
  metrics: UsageMetric[];
  note?: string;
}

export interface Verdict {
  platform: PlatformId | "milestone";
  status: Status;
  headline: string;
  detail: string;
}

export const AMBER_PCT = 70;
export const RED_PCT = 90;

/** Free-tier limits from the scaling plan (Dec 2026). */
export const FREE_LIMITS = {
  vercel: { invocations: 1_000_000, cpuHours: 4, transferGb: 100 },
  neon: { cuHours: 100, storageGb: 1, egressGb: 5 },
  resend: { daily: 100, monthly: 3_000 },
  blob: { storageGb: 1 },
} as const;

export function pctUsed(m: UsageMetric): number | null {
  if (m.used == null || m.limit == null || m.limit <= 0) return null;
  return (m.used / m.limit) * 100;
}

export function metricStatus(m: UsageMetric): Status {
  const pct = pctUsed(m);
  if (pct == null) return "unknown";
  if (pct >= RED_PCT) return "red";
  if (pct >= AMBER_PCT) return "amber";
  return "green";
}

const RANK: Record<Status, number> = { unknown: 0, green: 1, amber: 2, red: 3 };

export function platformStatus(p: PlatformUsage): Status {
  if (!p.connected) return "unknown";
  let worst: Status = "unknown";
  for (const m of p.metrics) {
    const s = metricStatus(m);
    if (RANK[s] > RANK[worst]) worst = s;
  }
  return worst;
}

/**
 * Projected days until `used` reaches `limit` at the current period's
 * average daily rate. Null when not computable or already over.
 */
export function daysToLimit(m: UsageMetric): number | null {
  if (m.used == null || m.limit == null) return null;
  if (m.used >= m.limit) return 0;
  const elapsed = m.periodDaysElapsed;
  if (!elapsed || elapsed <= 0 || m.used <= 0) return null;
  const perDay = m.used / elapsed;
  if (perDay <= 0) return null;
  return Math.floor((m.limit - m.used) / perDay);
}

export interface Milestone {
  users: number;
  label: string;
  expectedBill: string;
  nextActions: string[];
}

export const MILESTONES: Milestone[] = [
  {
    users: 1_000,
    label: "1K users",
    expectedBill: "$25-60/mo",
    nextActions: [
      "Vercel Pro $20/mo (commercial terms, no pause cliff), spend alert $50",
      "Neon Launch pay-as-you-go, restore history 7 days",
      "Resend Pro $20 when sustained above 70 emails/day",
      "Push notifications live to cut email dependence",
    ],
  },
  {
    users: 10_000,
    label: "10K users",
    expectedBill: "$60-150/mo",
    nextActions: [
      "Cloudflare Workers spike (OpenNext branch, benchmark vs Vercel)",
      "Separate prod Neon project from test/staging, autoscale ceiling 4 CU",
      "CDN-cache public pages and static API responses",
      "Load test 1k concurrent before the jump",
    ],
  },
  {
    users: 100_000,
    label: "100K users",
    expectedBill: "$200-450/mo",
    nextActions: [
      "Vercel usage billing or Cloudflare if the spike won",
      "Neon always-on 2-4 CU, archive Activity/LoginAttempt tables",
      "Resend 100k tier, receipts to R2 if Blob passes 50 GB",
      "Abuse limits on expense/invite creation",
    ],
  },
  {
    users: 500_000,
    label: "500K users",
    expectedBill: "$800-2,000/mo",
    nextActions: [
      "Benchmark containers vs Vercel on measured cost per 1k requests",
      "Queue for email/push/background jobs",
      "Infra target under $0.02 per monthly active user",
    ],
  },
  {
    users: 1_000_000,
    label: "1M users",
    expectedBill: "$2,000-5,000/mo",
    nextActions: [
      "Dedicated API + Postgres HA + Redis cache tier",
      "SES-class email with dedicated IPs",
      "On-call rotation, status page, incident runbooks",
    ],
  },
];

export function currentMilestone(totalUsers: number): Milestone | null {
  let current: Milestone | null = null;
  for (const m of MILESTONES) if (totalUsers >= m.users) current = m;
  return current;
}

export function nextMilestone(totalUsers: number): Milestone | null {
  for (const m of MILESTONES) if (totalUsers < m.users) return m;
  return null;
}

const UPGRADE: Record<PlatformId, { name: string; to: string; why: string }> = {
  vercel: {
    name: "Vercel",
    to: "Pro ($20/mo incl. $20 credit)",
    why: "Hobby pauses the feature for ~30 days over limit and is non-commercial only",
  },
  neon: {
    name: "Neon",
    to: "Launch (pay-as-you-go, no minimum)",
    why: "Free suspends compute for the rest of the period over compute/egress limits",
  },
  resend: {
    name: "Resend",
    to: "Pro ($20/mo, 50k emails, no daily cap)",
    why: "the 100/day cap blocks signup verification and password resets",
  },
  blob: {
    name: "Receipt storage (Blob)",
    to: "paid Blob, then R2 past ~50 GB",
    why: "Blob pauses when the free 1 GB is exceeded",
  },
};

function fmt(n: number): string {
  return n >= 100 ? Math.round(n).toLocaleString("en-US") : String(Math.round(n * 10) / 10);
}

/** One verdict per platform plus milestone verdicts. Plain language. */
export function buildVerdicts(
  platforms: PlatformUsage[],
  totalUsers: number,
): Verdict[] {
  const verdicts: Verdict[] = [];

  for (const p of platforms) {
    const up = UPGRADE[p.platform];
    if (!p.connected) {
      verdicts.push({
        platform: p.platform,
        status: "unknown",
        headline: `${up.name}: not connected`,
        detail: `Add the env keys (see card) to measure usage. Until then, watch the ${up.name} dashboard weekly; upgrade trigger is 70% of any free limit.`,
      });
      continue;
    }
    const status = platformStatus(p);
    const worst = [...p.metrics]
      .filter((m) => pctUsed(m) != null)
      .sort((a, b) => (pctUsed(b) ?? 0) - (pctUsed(a) ?? 0))[0];
    if (!worst) {
      verdicts.push({
        platform: p.platform,
        status: "unknown",
        headline: `${up.name}: connected, usage unavailable`,
        detail: p.note ?? "The platform API did not return usage numbers.",
      });
      continue;
    }
    const pct = Math.round(pctUsed(worst) ?? 0);
    const days = daysToLimit(worst);
    const pace =
      days != null && days > 0 ? ` At the current pace the limit lands in about ${days} days.` : "";
    if (status === "red") {
      verdicts.push({
        platform: p.platform,
        status,
        headline: `Upgrade ${up.name} to ${up.to} now`,
        detail: `${worst.label} is at ${pct}% of the free limit (${fmt(worst.used ?? 0)} of ${fmt(worst.limit ?? 0)} ${worst.unit}).${pace} Do not wait: ${up.why}.`,
      });
    } else if (status === "amber") {
      verdicts.push({
        platform: p.platform,
        status,
        headline: `Upgrade ${up.name} to ${up.to} soon`,
        detail: `${worst.label} is at ${pct}% of the free limit, past the 70% alert point.${pace} Plan the upgrade this cycle because ${up.why}.`,
      });
    } else {
      verdicts.push({
        platform: p.platform,
        status: "green",
        headline: `${up.name}: not yet`,
        detail: `Highest usage is ${worst.label} at ${pct}% of the free limit. Next step when it crosses 70%: ${up.to}.`,
      });
    }
  }

  const current = currentMilestone(totalUsers);
  const next = nextMilestone(totalUsers);
  if (current) {
    verdicts.push({
      platform: "milestone",
      status: "amber",
      headline: `Milestone reached: ${current.label} (expected bill ${current.expectedBill})`,
      detail: `Plan actions: ${current.nextActions.join("; ")}.`,
    });
  }
  if (next) {
    verdicts.push({
      platform: "milestone",
      status: "green",
      headline: `Next milestone: ${next.label} (${fmt(next.users - totalUsers)} users away, expected bill ${next.expectedBill})`,
      detail: `When it lands: ${next.nextActions.join("; ")}.`,
    });
  }
  return verdicts;
}
