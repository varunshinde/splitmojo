import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import { readFileSync } from "node:fs";

// Regression coverage for ux-audit #165-#170 (midday reviewer-fixer).
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.TRUST_PROXY = "1";
const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = (globalThis as Record<string, unknown>).__cookieJar as Map<string, string>;
      const value = v.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).set(name, value); },
    delete: (name: string) => { ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).delete(name); },
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.41" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

describe("#170 settle scope selector cannot force page overflow", () => {
  it("fieldset and form shrink; scope labels wrap", () => {
    const src = readFileSync("components/SettleRitual.tsx", "utf8");
    expect(src).toContain('<fieldset className="min-w-0">');
    expect(src).toContain('className="min-w-0 space-y-5"');
    expect(src).not.toContain("block truncate text-sm font-semibold");
  });
});

describe("#166/#167 activity rows show status and wrap", () => {
  const src = readFileSync("components/ActivityList.tsx", "utf8");
  it("settlement status badges + consequences render", () => {
    expect(src).toContain("Pending confirmation");
    expect(src).toContain("doesn't count until confirmed");
    expect(src).toContain("expense deleted — doesn't count");
    expect(src).toContain("still counts until the other person agrees");
    expect(src).toContain("Confirm or reject");
  });
  it("no truncating title/subtitle remains in activity rows", () => {
    expect(src).not.toContain("truncate");
    expect(src).toContain("break-words text-base font-medium");
  });
});

describe("#168 trusted devices subline wraps", () => {
  it("no truncate on the device subline; IP can break", () => {
    const src = readFileSync("app/settings/page.tsx", "utf8");
    expect(src).toContain('break-words text-[13px] text-neutral-500');
    expect(src).toContain('<span className="break-all">{d.ipAddress}</span>');
  });
});

const hasDb = !!process.env.DATABASE_URL?.includes("splitmojo_test");
const run = hasDb ? describe : describe.skip;

run("#165/#169 settings actions (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let me: any, friend: any, group: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return fd;
  };
  const redirectOf = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return "";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    const pw = await authUtils.hashPassword("ux-audit-password-1");
    me = await prisma.user.create({ data: { name: "Midday Me", email: `uxmid-me-${suffix}@example.com`, passwordHash: pw, emailVerifiedAt: new Date() } });
    friend = await prisma.user.create({ data: { name: "Midday Friend", email: `uxmid-fr-${suffix}@example.com`, passwordHash: pw, emailVerifiedAt: new Date() } });
    const [a, b] = me.id < friend.id ? [me.id, friend.id] : [friend.id, me.id];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: me.id } });
    group = await prisma.group.create({ data: { name: `Midday Group ${suffix}`, type: "trip" } });
    await prisma.groupMember.create({ data: { userId: me.id, groupId: group.id } });
    await prisma.groupMember.create({ data: { userId: friend.id, groupId: group.id } });
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId: me.id, expiresAt: authUtils.sessionExpiry() } });
    jar.set("session", token);
  });

  afterAll(async () => {
    await prisma.defaultSplit.deleteMany({ where: { userId: me.id } }).catch(() => {});
    await prisma.groupMember.deleteMany({ where: { groupId: group.id } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: group.id } }).catch(() => {});
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: me.id }, { userBId: me.id }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: me.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: [me.id, friend.id] } } }).catch(() => {});
  });

  it("#165 whitespace name flashes name_required and saves nothing", async () => {
    const msg = await redirectOf(() =>
      actions.updateProfileForm(form({ name: "   ", defaultCurrency: "EUR", liveCurrencyConversion: "on" })),
    );
    expect(msg).toContain("NEXT_REDIRECT /settings?error=name_required&card=profile#profile");
    const after = await prisma.user.findUnique({ where: { id: me.id } });
    expect(after.name).toBe("Midday Me");
    expect(after.defaultCurrency).toBe("USD");
    expect(after.liveCurrencyConversion).toBe(false);
  });

  it("#165 over-length name flashes name_too_long", async () => {
    const msg = await redirectOf(() =>
      actions.updateProfileForm(form({ name: "x".repeat(101), defaultCurrency: "USD" })),
    );
    expect(msg).toContain("error=name_too_long");
  });

  it("#169 group+friend together is rejected, nothing stored", async () => {
    const msg = await redirectOf(() =>
      actions.setDefaultSplitForm(form({ percentage: "33", groupId: group.id, otherUserId: friend.id })),
    );
    expect(msg).toContain("error=default_split_scope");
    expect(await prisma.defaultSplit.count({ where: { userId: me.id } })).toBe(0);
  });

  it("#169 re-saving a scope replaces instead of duplicating", async () => {
    await redirectOf(() => actions.setDefaultSplitForm(form({ percentage: "50", groupId: "", otherUserId: "" })));
    const msg = await redirectOf(() => actions.setDefaultSplitForm(form({ percentage: "60", groupId: "", otherUserId: "" })));
    expect(msg).toContain("notice=default_split_saved");
    const rows = await prisma.defaultSplit.findMany({ where: { userId: me.id, groupId: null, otherUserId: null } });
    expect(rows).toHaveLength(1);
    expect(rows[0].percentage).toBe(60);
  });

  it("#169 remove deletes only the owner's row", async () => {
    const mine = await prisma.defaultSplit.findFirst({ where: { userId: me.id } });
    const theirs = await prisma.defaultSplit.create({ data: { userId: friend.id, percentage: 40 } });
    await redirectOf(() => actions.removeDefaultSplitForm(form({ defaultSplitId: theirs.id })));
    expect(await prisma.defaultSplit.findUnique({ where: { id: theirs.id } })).not.toBeNull();
    const msg = await redirectOf(() => actions.removeDefaultSplitForm(form({ defaultSplitId: mine.id })));
    expect(msg).toContain("notice=default_split_removed");
    expect(await prisma.defaultSplit.findUnique({ where: { id: mine.id } })).toBeNull();
    await prisma.defaultSplit.deleteMany({ where: { userId: friend.id } }).catch(() => {});
  });
});
