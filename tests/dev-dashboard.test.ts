import { describe, it, expect } from "vitest";
import fs from "fs";
import {
  buildVerdicts,
  currentMilestone,
  daysToLimit,
  metricStatus,
  nextMilestone,
  pctUsed,
  platformStatus,
  type PlatformUsage,
} from "../lib/dev-dashboard-rules";

// Developer dashboard v1: pure rules engine thresholds/verdicts,
// milestone detection, projection math, admin gate on the page, and
// graceful not-connected platform fetchers when env keys are absent.

describe("dev dashboard rules", () => {
  it("status thresholds: green <70, amber 70-89, red >=90", () => {
    const m = (used: number) => ({ key: "k", label: "L", used, limit: 100, unit: "u" });
    expect(metricStatus(m(69))).toBe("green");
    expect(metricStatus(m(70))).toBe("amber");
    expect(metricStatus(m(89))).toBe("amber");
    expect(metricStatus(m(90))).toBe("red");
    expect(metricStatus({ key: "k", label: "L", used: null, limit: 100, unit: "u" })).toBe("unknown");
    expect(pctUsed(m(25))).toBe(25);
  });

  it("daysToLimit projects from period pace", () => {
    // 50 of 100 used in 10 days -> 5/day -> 10 days left.
    expect(
      daysToLimit({ key: "k", label: "L", used: 50, limit: 100, unit: "u", periodDaysElapsed: 10 }),
    ).toBe(10);
    expect(
      daysToLimit({ key: "k", label: "L", used: 100, limit: 100, unit: "u", periodDaysElapsed: 10 }),
    ).toBe(0);
    expect(daysToLimit({ key: "k", label: "L", used: 0, limit: 100, unit: "u", periodDaysElapsed: 10 })).toBeNull();
    expect(daysToLimit({ key: "k", label: "L", used: 50, limit: 100, unit: "u" })).toBeNull();
  });

  it("milestones detect current and next", () => {
    expect(currentMilestone(12)).toBeNull();
    expect(nextMilestone(12)?.label).toBe("1K users");
    expect(currentMilestone(1_500)?.label).toBe("1K users");
    expect(nextMilestone(1_500)?.label).toBe("10K users");
    expect(currentMilestone(2_000_000)?.label).toBe("1M users");
    expect(nextMilestone(2_000_000)).toBeNull();
  });

  it("verdicts: red says upgrade now, green says not yet, disconnected says add keys", () => {
    const platforms: PlatformUsage[] = [
      { platform: "vercel", connected: true, metrics: [{ key: "cpu", label: "Active CPU", used: 3.8, limit: 4, unit: "CPU-hours/mo", periodDaysElapsed: 20 }] },
      { platform: "neon", connected: true, metrics: [{ key: "cu", label: "Compute", used: 10, limit: 100, unit: "CU-hours/mo" }] },
      { platform: "resend", connected: false, metrics: [] },
      { platform: "blob", connected: true, metrics: [{ key: "s", label: "Receipt storage", used: 0.75, limit: 1, unit: "GB" }] },
    ];
    const v = buildVerdicts(platforms, 42);
    expect(v.find((x) => x.platform === "vercel")?.headline).toMatch(/Upgrade Vercel .* now/);
    expect(v.find((x) => x.platform === "vercel")?.status).toBe("red");
    expect(v.find((x) => x.platform === "neon")?.headline).toMatch(/not yet/);
    expect(v.find((x) => x.platform === "resend")?.headline).toMatch(/not connected/);
    expect(v.find((x) => x.platform === "blob")?.headline).toMatch(/soon/);
    expect(v.some((x) => x.platform === "milestone" && /Next milestone: 1K/.test(x.headline))).toBe(true);
    expect(platformStatus(platforms[0])).toBe("red");
    expect(platformStatus(platforms[2])).toBe("unknown");
  });

  it("milestone reached verdict at 1K users", () => {
    const v = buildVerdicts([], 1_200);
    expect(v.some((x) => /Milestone reached: 1K/.test(x.headline))).toBe(true);
  });
});

describe("dev dashboard page gate", () => {
  it("page requires admin before any data load", () => {
    const src = fs.readFileSync(new URL("../app/admin/dev/page.tsx", import.meta.url), "utf8");
    expect(src).toContain("await requireAdmin()");
    expect(src.indexOf("await requireAdmin()")).toBeLessThan(src.indexOf("getAdminOverview()"));
    const tabs = fs.readFileSync(new URL("../components/AdminTabs.tsx", import.meta.url), "utf8");
    expect(tabs).toContain('"/admin/dev"');
  });

  it("no platform token env names leak into client components", () => {
    const tabs = fs.readFileSync(new URL("../components/AdminTabs.tsx", import.meta.url), "utf8");
    expect(tabs).not.toMatch(/VERCEL_API_TOKEN|NEON_API_KEY|RESEND_USAGE_API_KEY|DEEPSEEK_API_KEY/);
  });
});

describe("dev dashboard not-connected fetchers", () => {
  it("missing env keys degrade gracefully without network", async () => {
    const saved = { ...process.env };
    for (const k of [
      "VERCEL_API_TOKEN", "VERCEL_TEAM_ID", "VERCEL_PROJECT_ID",
      "NEON_API_KEY", "NEON_PROJECT_ID", "NEON_ORG_ID",
      "RESEND_USAGE_API_KEY", "DEEPSEEK_API_KEY",
    ]) delete process.env[k];
    try {
      const mod = await import("../lib/dev-dashboard");
      const vercel = await mod.getVercelUsage();
      expect(vercel.connected).toBe(false);
      const neon = await mod.getNeonUsage(500_000_000);
      expect(neon.connected).toBe(false);
      expect(neon.metrics[0].used).toBeCloseTo(0.5);
      const resend = await mod.getResendUsage();
      expect(resend.connected).toBe(false);
      const blob = mod.getBlobUsage(250_000_000, 3);
      expect(blob.connected).toBe(true);
      expect(blob.metrics[0].used).toBeCloseTo(0.25);
      const summary = await mod.getDeepSeekSummary([], {});
      expect(summary).toBeNull();
      // DB stats against the test database: largest-tables query must
      // actually return rows (relname needs a ::text cast for Prisma).
      if ((process.env.DATABASE_URL ?? "").includes("splitmojo_test")) {
        const db = await mod.getDevDbStats();
        expect(db.dbSizeBytes).toBeGreaterThan(0);
        expect(db.topTables.length).toBeGreaterThan(0);
        expect(db.topTables[0].bytes).toBeGreaterThan(0);
      }
    } finally {
      process.env = saved;
    }
  });
});
