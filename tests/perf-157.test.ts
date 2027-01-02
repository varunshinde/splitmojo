import { describe, it, expect } from "vitest";
import fs from "fs";

// #157 performance guards: duplicate queries and full-row user selects
// on hot paths must not creep back. Money data is never cached across
// requests; dedupe is request-scoped cache() only.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const data = read("lib/data.ts");
const auth = read("lib/auth.ts");
const schema = read("prisma/schema.prisma");

describe("perf dedupe + lean selects (#157)", () => {
  it("session and friendships are request-scoped cache() deduped", () => {
    expect(auth).toContain("export const getCurrentUser = cache(");
    expect(data).toContain("export const getFriendships = cache(");
  });
  it("hot data helpers never select full user rows", () => {
    expect(data).not.toContain("user: true");
    expect(data).not.toContain("paidBy: true");
    expect(data).not.toContain("fromUser: true");
    expect(data).not.toContain("toUser: true");
    expect(data).toContain("publicUserSelect");
    // The public shape itself must exclude credential/geo columns.
    const shape = data.slice(data.indexOf("publicUserSelect"), data.indexOf("as const", data.indexOf("publicUserSelect")));
    expect(shape).not.toContain("passwordHash");
    expect(shape).not.toContain("signupCountry");
  });
  it("activity feed is bounded and pickers use lean group summaries", () => {
    // #276: bounded load-older (cap 1000, one extra record per source
    // to measure overflow) replaces the fixed 100 fetch.
    expect(read("app/activity/page.tsx")).toContain("getActivityFeed(me, { take: show })");
    expect(read("lib/activity-feed.ts")).toContain("take: take + 1");
    expect(read("components/ActivityList.tsx")).toContain("MAX_SHOW = 1000");
    expect(read("app/settings/page.tsx")).toContain("getMyGroupSummaries");
    expect(read("app/expenses/new/page.tsx")).toContain("getMyGroupSummaries");
  });
  it("region is colocated with the database", () => {
    // Neon production is aws us-west-2; pdx1 keeps queries local.
    expect(read("vercel.json")).toContain('"pdx1"');
    expect(schema).toBeTruthy();
  });
  it("no cross-request money caching was introduced", () => {
    for (const src of [data, auth, read("app/dashboard/page.tsx"), read("app/friends/page.tsx")]) {
      expect(src).not.toContain("unstable_cache");
    }
  });
});
