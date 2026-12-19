import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// ux-audit #226-#230 (add-expense batch): non-participant payer is
// visible, stale friend/group links say so, OCR-failure items section
// collapses, picker note never truncates, coin legend names wrap.
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const addForm = read("components/AddExpenseForm.tsx");
const groupForm = read("components/GroupExpenseForm.tsx");
const editForm = read("components/EditExpenseForm.tsx");
const splitControls = read("components/SplitControls.tsx");
const picker = read("components/ParticipantPicker.tsx");
const coin = read("components/SplitCoinPreview.tsx");
const items = read("components/ScannedItems.tsx");
const newPage = read("app/expenses/new/page.tsx");

describe("#226 paid by visibility", () => {
  it("options annotate pending and invited people", () => {
    expect(addForm).toContain('" · request pending"');
    expect(addForm).toContain('" · invited"');
    expect(editForm).toContain('" · request pending"');
    expect(editForm).toContain('" · invited"');
  });
  it("non-participant payer gets a literal consequence line in all three forms", () => {
    expect(splitControls).toContain("PayerNotInSplitNote");
    expect(splitControls).toContain("is not in this split, so everyone in the split owes");
    expect(splitControls).toContain("friend request is still pending. Saving still creates this balance.");
    for (const src of [addForm, groupForm, editForm]) {
      expect(src).toContain("<PayerNotInSplitNote");
      expect(src).toContain("!participantIds.includes(");
    }
  });
  it("share labels are viewer-based, not payer-based", () => {
    expect(splitControls).toContain("person.id === meId");
    expect(splitControls).not.toContain("person.id === payerId\n                        ? \"your share\"");
    expect(splitControls).not.toContain("person.id === payerId ? \"your\"");
  });
});

describe("#227 stale friend/group link", () => {
  it("notice names only the invalid link, form stays usable", () => {
    expect(newPage).toContain("badFriendLink");
    expect(newPage).toContain("badGroupLink");
    expect(newPage).toContain("That friend link is no longer valid. Pick who this expense is for below.");
    expect(newPage).toContain("That group link is no longer valid. Pick who this expense is for below.");
    expect(newPage).toContain('role="status"');
  });
});

describe("#228 scan with no items read", () => {
  it("collapses to a manual-add door instead of dead controls", () => {
    expect(addForm).toContain("scan && scanItems.length === 0 && !useItemSplit");
    expect(addForm).toContain("Add items manually");
    expect(addForm).toContain("setScanItems([newScanItemDraft()])");
  });
  it("empty copy only says turn off when item splitting is on", () => {
    expect(items).toContain("useItemSplit\n            ? \"No items yet. Add at least one item, or turn off");
    expect(items).toContain("No items yet. Add an item if you want to split by items.");
    expect(items).not.toContain("add them above, or turn off item splitting");
  });
});

describe("#229 picker note and targets", () => {
  it("note renders before email so the status never truncates", () => {
    expect(picker).toContain("[person.note, person.email]");
    expect(picker).not.toContain("[person.email, person.note]");
  });
  it("sheet controls are 44px on mobile, desktop density kept", () => {
    expect(picker).toContain("flex h-11 w-11 items-center justify-center rounded-full bg-neutral-100");
    expect(picker.match(/min-h-11 rounded-lg px-2 font-semibold/g)?.length).toBe(2);
    expect(picker).toContain("md:min-h-8");
  });
});

describe("#230 coin legend names", () => {
  it("legend stacks full-width under the coin on mobile, names wrap, amounts never wrap", () => {
    expect(coin).toContain("flex flex-col gap-3 sm:flex-row sm:items-center");
    expect(coin).toContain("min-w-0 flex-1 break-words");
    expect(coin).not.toContain("flex-1 truncate font-medium");
    expect(coin).toContain("shrink-0 whitespace-nowrap font-semibold tabular-nums");
  });
});

// DB-backed: the intentional flow #226 preserves. A pending friend who
// is not a participant can be the payer, and the splits stay exact.
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^[\"']|[\"']$/g, "");
}
const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar226 = jar;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = (globalThis as Record<string, unknown>).__cookieJar226 as Map<string, string>;
      const value = v.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => { ((globalThis as Record<string, unknown>).__cookieJar226 as Map<string, string>).set(name, value); },
    delete: (name: string) => { ((globalThis as Record<string, unknown>).__cookieJar226 as Map<string, string>).delete(name); },
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.226" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
vi.mock("../lib/mail", () => ({
  sendEmail: async () => ({ ok: true }),
  getAppUrl: () => "http://localhost:3000",
  verificationEmailHtml: () => "verify",
  existingAccountEmailHtml: () => "existing",
  resetEmailHtml: () => "reset",
  deviceCodeEmailHtml: (code: string) => code,
  newSigninAlertEmailHtml: () => "alert",
  friendInviteEmailHtml: () => "invite",
  friendRequestEmailHtml: () => "request",
  groupInviteEmailHtml: () => "group invite",
}));

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;

run("#226 pending non-participant payer still saves exactly (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let userA: any, userB: any, userC: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  const befriend = async (x: string, y: string, status: string, requestedById: string) => {
    const [a, b] = x < y ? [x, y] : [y, x];
    await prisma.friendship.create({ data: { userAId: a, userBId: b, status, requestedById } });
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    authUtils = await import("../lib/auth-utils");
    userA = await prisma.user.create({ data: { name: "Payer A", email: `payer-a-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    userB = await prisma.user.create({ data: { name: "Payer B", email: `payer-b-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    userC = await prisma.user.create({ data: { name: "Payer C", email: `payer-c-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() } });
    const token = authUtils.generateSessionToken();
    await prisma.session.create({ data: { tokenHash: authUtils.hashToken(token), userId: userA.id, expiresAt: authUtils.sessionExpiry() } });
    jar.set("session", token);
    await befriend(userA.id, userB.id, "ACCEPTED", userA.id);
    // C's request to A is still pending; C is not a participant below.
    await befriend(userA.id, userC.id, "PENDING", userC.id);
  }, 60000);

  afterAll(async () => {
    const ids = [userA.id, userB.id, userC.id];
    const exps = await prisma.expense.findMany({
      where: { OR: [{ paidById: { in: ids } }, { splits: { some: { userId: { in: ids } } } }] },
      select: { id: true },
    }).catch(() => []);
    const expIds = exps.map((e: { id: string }) => e.id);
    if (expIds.length) {
      await prisma.expenseSplit.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.activity.deleteMany({ where: { groupId: null, OR: [{ userId: { in: ids } }, { subjectId: { in: ids } }] } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { id: { in: expIds } } }).catch(() => {});
    }
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("USD 10 split A+B paid by pending non-participant C: 500/500 exact", async () => {
    await expect(actions.addExpenseForm(form({
      context: "friends", description: "Pending payer dinner", amount: "10.00", currency: "USD",
      paidById: userC.id, participantIds: [userA.id, userB.id], mode: "equal",
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    const e = await prisma.expense.findFirst({ where: { description: "Pending payer dinner" }, include: { splits: true } });
    expect(e.paidById).toBe(userC.id);
    expect(e.splits).toHaveLength(2);
    expect(e.splits.find((s: { userId: string }) => s.userId === userA.id).amountOwedInCents).toBe(500);
    expect(e.splits.find((s: { userId: string }) => s.userId === userB.id).amountOwedInCents).toBe(500);
  }, 30000);
});
