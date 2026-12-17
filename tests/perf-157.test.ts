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
    expect(read("app/activity/page.tsx")).toContain("getMyRecentActivityRecords(me.id, 100)");
    expect(read("app/settings/page.tsx")).toContain("getMyGroupSummaries");
    expect(read("app/expenses/new/page.tsx")).toContain("getMyGroupSummaries");
  });
  it("hot-path indexes exist in schema and migration", () => {
    expect(schema).toContain("@@index([userId])");
    expect(schema).toContain("@@index([groupId])");
    const migration = read("prisma/migrations/20261217080000_perf_indexes/migration.sql");
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS "ExpenseSplit_userId_idx"');
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS "GroupMember_groupId_idx"');
  });
  it("no cross-request money caching was introduced", () => {
    for (const src of [data, auth, read("app/dashboard/page.tsx"), read("app/friends/page.tsx")]) {
      expect(src).not.toContain("unstable_cache");
    }
  });
});
