import { describe, it, expect } from "vitest";
import fs from "fs";

// #137: the dashboard spending card was an orphan on desktop (sidebar
// already links Insights) and oversized on mobile. It becomes one
// slim mobile-only doorway row; the skeleton matches.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const dashboard = read("app/dashboard/page.tsx");
const loading = read("app/dashboard/loading.tsx");

describe("dashboard Insights doorway (#137)", () => {
  it("full spending card is gone", () => {
    expect(dashboard).not.toContain('aria-label="Your spending"');
    expect(dashboard).not.toContain("text-[32px]");
    expect(dashboard).not.toContain("See insights");
  });
  it("one mobile-only whole-row link, ink amount, >=52px", () => {
    expect(dashboard).toContain('href="/insights"');
    expect(dashboard).toContain("md:hidden");
    expect(dashboard).toContain("min-h-[52px]");
    expect(dashboard).toContain("Your share this month");
    expect(dashboard).toContain("tabular-nums");
  });
  it("skeleton doorway is slim and mobile-only", () => {
    expect(loading).toContain("md:hidden");
  });
});
