import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";

// #360 receipt bill composition: proportional tax/tip by split basis,
// tip presets pre-tax, two receipts, add tip after save. Pure math and
// OCR always run; DB flows run against splitmojo_test via the guarded
// runner (migration 20270101120000 applied there first).
for (const line of fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__cookieJar = jar;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = (globalThis as Record<string, unknown>).__cookieJar as Map<string, string>;
      const value = v.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).set(name, value);
    },
    delete: (name: string) => {
      ((globalThis as Record<string, unknown>).__cookieJar as Map<string, string>).delete(name);
    },
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.60" }),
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
vi.mock("../lib/storage", () => ({
  storage: {
    save: async (fileName: string, data: Buffer) => ({
      filePath: `mock://${Date.now()}-${Math.random()}-${fileName}`,
      fileSizeBytes: BigInt(data.byteLength),
    }),
    remove: async () => {},
    read: async () => null,
  },
}));

import {
  allocateSigned, breakdownSum, composeSplit, legacyItemizedBreakdown,
  proposeSlipMerge, tipFromPercent,
} from "../lib/composition";
import { itemizedSplits } from "../lib/splits";
import { splitPreview } from "../lib/split-preview";
import { parseReceiptText } from "../lib/ocr-parse";

const DINNER_ITEMS = [
  { description: "Steak", amountInCents: 6000, assignedToUserIds: ["a"] },
  { description: "Salad", amountInCents: 2000, assignedToUserIds: ["b"] },
  { description: "Pasta", amountInCents: 2000, assignedToUserIds: ["c"] },
];
const DINNER_CHARGES = [
  { kind: "tax" as const, amountInCents: 850 },
  { kind: "tip" as const, amountInCents: 2000 },
];

describe("composition math (#360 design examples)", () => {
  it("items mode: tax and tip follow what each person ordered", () => {
    const result = composeSplit({
      totalInCents: 12850, mode: "items", participantIds: ["a", "b", "c"],
      items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    expect(result.splits.map((s) => s.amountOwedInCents)).toEqual([7710, 2570, 2570]);
    expect(result.splits[0].breakdown).toMatchObject({ itemsInCents: 6000, taxInCents: 510, tipInCents: 1200 });
    expect(result.unaccountedInCents).toBe(0);
    for (const s of result.splits) expect(breakdownSum(s.breakdown)).toBe(s.amountOwedInCents);
  });

  it("shares mode: tax and tip follow share weights 2:1:1", () => {
    const result = composeSplit({
      totalInCents: 12850, mode: "shares", participantIds: ["a", "b", "c"],
      values: { a: 2, b: 1, c: 1 }, items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    expect(result.splits.map((s) => s.amountOwedInCents)).toEqual([6425, 3213, 3212]);
    expect(result.splits.map((s) => s.breakdown.taxInCents)).toEqual([425, 213, 212]);
    expect(result.splits.map((s) => s.breakdown.tipInCents)).toEqual([1000, 500, 500]);
  });

  it("equal, percent and exact bases carry the charges too", () => {
    const equal = composeSplit({
      totalInCents: 12850, mode: "equal", participantIds: ["a", "b"],
      items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    expect(equal.splits.map((s) => s.breakdown.taxInCents)).toEqual([425, 425]);

    const percent = composeSplit({
      totalInCents: 12850, mode: "percentage", participantIds: ["a", "b"],
      values: { a: 75, b: 25 }, items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    expect(percent.splits[0].breakdown.tipInCents).toBe(1500);
    expect(percent.splits.reduce((x, s) => x + s.amountOwedInCents, 0)).toBe(12850);

    const exact = composeSplit({
      totalInCents: 12850, mode: "exact", participantIds: ["a", "b", "c"],
      values: { a: 7710, b: 2570, c: 2570 }, items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    // Exact amounts are authoritative; breakdown explains them.
    expect(exact.splits.map((s) => s.amountOwedInCents)).toEqual([7710, 2570, 2570]);
    for (const s of exact.splits) expect(breakdownSum(s.breakdown)).toBe(s.amountOwedInCents);
  });

  it("signed largest-remainder rounding sums exactly, discounts included", () => {
    expect(allocateSigned(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateSigned(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocateSigned(101, [2, 1, 1])).toEqual([51, 25, 25]);
    expect(allocateSigned(500, [0, 1])).toEqual([0, 500]);
    const result = composeSplit({
      totalInCents: 10831, mode: "items", participantIds: ["a", "b", "c"],
      items: [
        { amountInCents: 5000, assignedToUserIds: ["a"] },
        { amountInCents: 3600, assignedToUserIds: ["b", "c"] },
      ],
      charges: [
        { kind: "tax", amountInCents: 731 },
        { kind: "fee", label: "Service fee", amountInCents: 200 },
        { kind: "discount", amountInCents: -500 },
        { kind: "tip", amountInCents: 1800 },
      ],
    });
    expect(result.splits.reduce((x, s) => x + s.amountOwedInCents, 0)).toBe(10831);
    expect(result.splits.reduce((x, s) => x + s.breakdown.discountsInCents, 0)).toBe(-500);
    for (const s of result.splits) expect(breakdownSum(s.breakdown)).toBe(s.amountOwedInCents);
  });

  it("zero-item participant owes no tax or tip; zero share weight too", () => {
    const result = composeSplit({
      totalInCents: 12850, mode: "items", participantIds: ["a", "b", "c", "d"],
      items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    const d = result.splits.find((s) => s.userId === "d")!;
    expect(d.amountOwedInCents).toBe(0);
    expect(d.breakdown.taxInCents).toBe(0);
    expect(d.breakdown.tipInCents).toBe(0);

    const shares = composeSplit({
      totalInCents: 12850, mode: "shares", participantIds: ["a", "b"],
      values: { a: 1, b: 0 }, items: DINNER_ITEMS, charges: DINNER_CHARGES,
    });
    expect(shares.splits[1].amountOwedInCents).toBe(0);
  });

  it("per-charge overrides: equal fee, selected discount, by-items tax in shares mode", () => {
    const result = composeSplit({
      totalInCents: 10000, mode: "shares", participantIds: ["a", "b"],
      values: { a: 3, b: 1 },
      items: [
        { amountInCents: 6000, assignedToUserIds: ["a"] },
        { amountInCents: 2000, assignedToUserIds: ["b"] },
      ],
      charges: [
        { kind: "fee", label: "Delivery", amountInCents: 1000, allocation: "equal" },
        { kind: "discount", label: "Coupon", amountInCents: -500, allocation: "selected", selectedUserIds: ["b"] },
        { kind: "tax", amountInCents: 1500, allocation: "items" },
      ],
    });
    expect(result.splits[0].breakdown.feesInCents).toBe(500);
    expect(result.splits[1].breakdown.discountsInCents).toBe(-500);
    expect(result.splits[0].breakdown.discountsInCents).toBe(0);
    expect(result.splits.map((s) => s.breakdown.taxInCents)).toEqual([1125, 375]);
    expect(result.splits.reduce((x, s) => x + s.amountOwedInCents, 0)).toBe(10000);
  });

  it("unaccounted gap is explicit and warned, never a dead end", () => {
    const over = composeSplit({
      totalInCents: 11800, mode: "items", participantIds: ["a", "b"],
      items: [{ amountInCents: 10000, assignedToUserIds: [] }],
      charges: [{ kind: "tip", amountInCents: 2400 }],
    });
    expect(over.unaccountedInCents).toBe(-600);
    expect(over.warnings).toContain("composition_exceeds_total");
    expect(over.splits.reduce((x, s) => x + s.amountOwedInCents, 0)).toBe(11800);

    const under = composeSplit({
      totalInCents: 11000, mode: "equal", participantIds: ["a", "b"],
      items: [{ amountInCents: 10000, assignedToUserIds: [] }],
      charges: [],
    });
    expect(under.unaccountedInCents).toBe(1000);
    expect(under.warnings).toContain("unaccounted_positive");
    expect(under.charges.some((c) => c.kind === "unaccounted" && c.amountInCents === 1000)).toBe(true);
  });

  it("impossible states throw; tip percent is pre-tax by basis", () => {
    expect(() => composeSplit({ totalInCents: 0, mode: "equal", participantIds: ["a"] })).toThrow();
    expect(() => composeSplit({ totalInCents: 100, mode: "items", participantIds: ["a"], items: [] })).toThrow(/at least one item/);
    expect(() => composeSplit({
      totalInCents: 100, mode: "percentage", participantIds: ["a", "b"], values: { a: 40, b: 40 },
    })).toThrow(/sum to 100/);
    expect(tipFromPercent(10000, 20)).toBe(2000);
    expect(tipFromPercent(8600, 18)).toBe(1548);
  });

  it("Equal preview uses server composition rounding, not total-only rounding", () => {
    const input = {
      amountCents: 100, mode: "equal" as const,
      participantIds: ["a", "b", "c"], values: {}, currency: "USD",
    };
    // Total-only Equal gives the extra cent to A. The server allocates
    // the $0.50 items and $0.50 tax separately, so A and B each get a
    // rounding cent and C is one cent lower.
    expect(splitPreview(input).shares.map((x) => x.amountOwedInCents)).toEqual([34, 33, 33]);
    const composition = {
      items: [{ amountInCents: 50, assignedToUserIds: [] }],
      charges: [{ kind: "tax" as const, amountInCents: 50 }],
      rememberedValues: { exact: {}, percentage: {}, shares: {} },
    };
    expect(splitPreview({ ...input, composition }).shares.map((x) => x.amountOwedInCents))
      .toEqual([34, 34, 32]);
    expect(composeSplit({
      totalInCents: 100, mode: "equal", participantIds: input.participantIds,
      items: composition.items, charges: composition.charges,
    }).splits.map((x) => x.amountOwedInCents)).toEqual([34, 34, 32]);
  });

  it("legacy itemized breakdown reproduces equal-remainder balances cent-for-cent", () => {
    const items = [
      { amountInCents: 600, assignedToUserIds: ["b"] },
      { amountInCents: 1400, assignedToUserIds: [] },
      { amountInCents: 333, assignedToUserIds: ["a", "b", "c"] },
    ];
    const legacy = itemizedSplits(3001, items, ["a", "b", "c"]);
    const composed = legacyItemizedBreakdown(3001, items, ["a", "b", "c"]);
    expect(composed.splits.map((s) => s.amountOwedInCents))
      .toEqual(legacy.map((s) => s.amountOwedInCents));
    expect(composed.charges).toHaveLength(1);
    expect(composed.charges[0]).toMatchObject({ kind: "unaccounted", allocation: "equal", source: "legacy" });
  });

  it("slip merge proposal warns on double tip, auto-gratuity, duplicate, large tip, lower total", () => {
    const proposal = proposeSlipMerge({
      currentTotalInCents: 10000, currentTipInCents: 1500, serviceChargeInCents: 1500,
      itemsSubtotalInCents: 8600, slipTipInCents: 5000, slipTotalInCents: 9000,
      duplicateHash: true, merchantMismatch: true,
    });
    expect(proposal.warnings).toEqual(expect.arrayContaining([
      "duplicate_slip", "tip_already_present", "service_charge_already_included",
      "slip_total_lower", "large_tip", "merchant_mismatch",
    ]));
    const inferred = proposeSlipMerge({
      currentTotalInCents: 10000, currentTipInCents: 0, serviceChargeInCents: 0,
      itemsSubtotalInCents: 8600, slipTipInCents: null, slipTotalInCents: 11800,
      duplicateHash: false, merchantMismatch: false,
    });
    expect(inferred).toMatchObject({ tipInCents: 1800, tipInferred: true, warnings: [] });
  });
});

describe("OCR composition (#360)", () => {
  it("classifies subtotal, tax, service fee, discount, tip and total", () => {
    const parsed = parseReceiptText([
      "Bistro Verde",
      "Steak 60.00",
      "Salad 20.00",
      "Pasta 20.00",
      "Subtotal 100.00",
      "Sales Tax 8.50",
      "Service charge 2.00",
      "Coupon -5.00",
      "Tip 20.00",
      "TOTAL 125.50",
    ].join("\n"));
    expect(parsed.items).toHaveLength(3);
    expect(parsed.subtotalInCents).toBe(10000);
    expect(parsed.taxInCents).toBe(850);
    expect(parsed.tipInCents).toBe(2000);
    expect(parsed.fees).toEqual([{ label: "Service charge", amountInCents: 200 }]);
    expect(parsed.discounts?.[0].amountInCents).toBe(-500);
    expect(parsed.totalInCents).toBe(12550);
    expect(parsed.charges?.map((c) => c.kind)).toEqual(["tax", "fee", "discount", "tip"]);
    expect(parsed.isSignedSlip).toBe(false);
  });

  it("auto-gratuity is a fee, and a suggested-tip table is never tip", () => {
    const parsed = parseReceiptText([
      "Bistro Verde",
      "Steak 60.00",
      "Salad 40.00",
      "Subtotal 100.00",
      "Tax 8.50",
      "Auto-gratuity 18.00",
      "Suggested tip:",
      "15% 15.00",
      "18% 18.00",
      "20% 20.00",
      "TOTAL 126.50",
    ].join("\n"));
    expect(parsed.tipInCents).toBeNull();
    expect(parsed.fees).toEqual([{ label: "Auto-gratuity", amountInCents: 1800 }]);
    expect(parsed.totalInCents).toBe(12650);
  });

  it("detects a signed slip: tip + total, signature, card line, no items", () => {
    const parsed = parseReceiptText([
      "Bistro Verde",
      "VISA ****1234",
      "Amount 100.00",
      "Tip 18.00",
      "Total 118.00",
      "Signature X____________",
    ].join("\n"));
    expect(parsed.items).toEqual([]);
    expect(parsed.tipInCents).toBe(1800);
    expect(parsed.totalInCents).toBe(11800);
    expect(parsed.isSignedSlip).toBe(true);
    expect(parsed.hasSignatureLine).toBe(true);
    expect(parsed.hasCardLine).toBe(true);
    // Card digits are never returned as data.
    expect(JSON.stringify(parsed)).not.toContain("1234");
  });
});

describe("mode switching preserves state (source)", () => {
  const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
  it("all five modes always render, scan never hides the picker", () => {
    const controls = read("../components/SplitControls.tsx");
    for (const label of ["Items", "Equal", "Exact", "Percent", "Shares"]) {
      expect(controls).toContain(`label: "${label}"`);
    }
    for (const form of ["../components/AddExpenseForm.tsx", "../components/GroupExpenseForm.tsx", "../components/EditExpenseForm.tsx"]) {
      const source = read(form);
      expect(source).toContain("<SplitModePicker");
      expect(source).toContain("<CompositionSection");
      expect(source).not.toContain("useItemSplit");
      expect(source).not.toContain("Split by these items");
    }
  });
  it("tip UI is payer-gated, explicit on existing tip, and discoverable without a photo", () => {
    const addTip = read("../components/AddTipCard.tsx");
    expect(addTip).toContain("already has a");
    expect(addTip).toContain("Add more tip");
    expect(addTip).toContain("Replace tip");
    expect(addTip).toContain("Custom tip amount");
    expect(addTip).toContain('name="tipAction"');

    const composition = read("../components/BillComposition.tsx");
    // Custom tip amount renders before any preset is chosen.
    expect(composition).toContain("tipDraft ?? emptyTipDraft");
    expect(composition).toContain('fixedLabel: "Custom tip amount"');
    expect(composition).toContain("already has a");
    expect(composition).toContain("to tip");
    expect(composition).toContain("to tax");
    expect(composition).toContain("Keep difference");
    expect(composition).toContain("Who pays this?");

    const receipt = read("../app/receipts/[id]/page.tsx");
    expect(receipt).toContain('id="add-tip"');
    expect(receipt).toContain("isPayer ? (");
    expect(receipt).toContain("can add or change tip");
    expect(receipt).toContain("no receipt photo needed");

    const edit = read("../app/expenses/[id]/edit/page.tsx");
    expect(edit).toContain("Add tip — no receipt photo needed");
    expect(edit).toContain("Expense details");
    expect(edit).toContain("can change the amount, items, charges, tip, or split");

    for (const page of ["../app/activity/page.tsx", "../app/friends/[id]/page.tsx", "../app/groups/[id]/page.tsx"]) {
      expect(read(page)).toContain("#add-tip");
    }
    for (const form of ["../components/AddExpenseForm.tsx", "../components/GroupExpenseForm.tsx", "../components/EditExpenseForm.tsx"]) {
      expect(read(form)).toContain("composition={{");
    }
  });
  it("migration is additive with legacy backfill", () => {
    const sql = read("../prisma/migrations/20270101120000_receipt_composition_360/migration.sql");
    expect(sql).toContain('CREATE TABLE "ExpenseCharge"');
    expect(sql).toContain("'legacy'");
    expect(sql).toContain('"unaccountedInCents" = "amountOwedInCents"');
    expect(sql).not.toMatch(/DROP TABLE|DROP COLUMN/);
  });
});

const hasDb = !!process.env.DATABASE_URL;
const run = hasDb ? describe : describe.skip;
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(600, 7),
]);
const PNG2 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(700, 9),
]);

run("composition flows (DB)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any, actions: any, ledger: any, authUtils: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let userA: any, userB: any, userC: any, group: any;
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const form = (fields: Record<string, string | string[]>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) v.forEach((x) => fd.append(k, x));
      else fd.set(k, v);
    }
    return fd;
  };
  const asUser = async (user: { id: string }) => {
    const token = authUtils.generateSessionToken();
    await prisma.session.create({
      data: { tokenHash: authUtils.hashToken(token), userId: user.id, expiresAt: authUtils.sessionExpiry() },
    });
    jar.set("session", token);
  };

  beforeAll(async () => {
    prisma = (await import("../lib/db")).prisma;
    actions = await import("../app/actions");
    ledger = await import("../lib/api-v1-ledger");
    authUtils = await import("../lib/auth-utils");
    const mk = (name: string, tag: string) => prisma.user.create({
      data: { name, email: `comp360-${tag}-${suffix}@example.com`, passwordHash: "x", emailVerifiedAt: new Date() },
    });
    userA = await mk("Comp A", "a");
    userB = await mk("Comp B", "b");
    userC = await mk("Comp C", "c");
    for (const other of [userB, userC]) {
      const [a, b] = userA.id < other.id ? [userA.id, other.id] : [other.id, userA.id];
      await prisma.friendship.create({ data: { userAId: a, userBId: b, status: "ACCEPTED", requestedById: userA.id } });
    }
    group = await prisma.group.create({ data: { name: `Comp group ${suffix}`, baseCurrency: "USD" } });
    for (const user of [userA, userB, userC]) {
      await prisma.groupMember.create({ data: { userId: user.id, groupId: group.id, status: "MEMBER" } });
    }
    await asUser(userA);
  }, 60000);

  afterAll(async () => {
    const ids = [userA.id, userB.id, userC.id];
    const exps = await prisma.expense.findMany({
      where: { OR: [{ paidById: { in: ids } }, { splits: { some: { userId: { in: ids } } } }] },
      select: { id: true },
    }).catch(() => []);
    const expIds = exps.map((e: { id: string }) => e.id);
    if (expIds.length) {
      await prisma.receipt.deleteMany({ where: { expenseId: { in: expIds } } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { id: { in: expIds } } }).catch(() => {});
    }
    await prisma.settlement.deleteMany({
      where: { OR: [{ fromUserId: { in: ids } }, { toUserId: { in: ids } }] },
    }).catch(() => {});
    await prisma.activity.deleteMany({ where: { OR: [{ userId: { in: ids } }, { subjectId: { in: ids } }] } }).catch(() => {});
    await prisma.idempotencyRecord.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.notificationOutbox.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.group.deleteMany({ where: { id: group.id } }).catch(() => {});
    await prisma.friendship.deleteMany({ where: { OR: [{ userAId: { in: ids } }, { userBId: { in: ids } }] } }).catch(() => {});
    await prisma.session.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.$disconnect();
  }, 60000);

  it("friend create: items + tax + tip proportional, charges and breakdown stored", async () => {
    const fd = form({
      context: "friends", description: `Comp dinner ${suffix}`, amount: "128.50", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id, userC.id],
      mode: "items", composition: "1",
      scannedItems: JSON.stringify([
        { description: "Steak", amountInCents: 6000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountInCents: 2000, assignedToUserIds: [userB.id] },
        { description: "Pasta", amountInCents: 2000, assignedToUserIds: [userC.id] },
      ]),
      charges: JSON.stringify([
        { kind: "tax", label: "Tax", amountInCents: 850, allocation: "inherit", selectedUserIds: [], source: "ocr" },
        { kind: "tip", label: "Tip", amountInCents: 2000, allocation: "inherit", selectedUserIds: [], source: "manual" },
      ]),
      idempotencyKey: `comp360-${suffix}-friend`,
    });
    fd.set("receipt", new File([new Uint8Array(PNG)], "receipt.png", { type: "image/png" }));
    fd.set("receiptRole", "itemized");
    fd.set("slipReceipt", new File([new Uint8Array(PNG2)], "slip.png", { type: "image/png" }));
    await expect(actions.addExpenseForm(fd)).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);

    const e = await prisma.expense.findFirst({
      where: { description: `Comp dinner ${suffix}` },
      include: { splits: true, charges: true, receipts: true, items: true },
    });
    expect(e.splitMode).toBe("items");
    expect(e.splits.find((x: { userId: string }) => x.userId === userA.id).amountOwedInCents).toBe(7710);
    expect(e.splits.find((x: { userId: string }) => x.userId === userB.id).amountOwedInCents).toBe(2570);
    const aSplit = e.splits.find((x: { userId: string }) => x.userId === userA.id);
    expect(aSplit.taxInCents).toBe(510);
    expect(aSplit.tipInCents).toBe(1200);
    expect(e.charges.map((c: { kind: string }) => c.kind).sort()).toEqual(["tax", "tip"]);
    // Both photos saved with roles; legacy pointer on the itemized one.
    expect(e.receipts.map((r: { role: string }) => r.role).sort()).toEqual(["itemized", "signed_slip"]);
    expect(e.receipts.every((r: { contentHash: string | null }) => r.contentHash)).toBe(true);
    expect(e.receiptId).toBe(e.receipts.find((r: { role: string }) => r.role === "itemized").id);
  }, 30000);

  it("group create: shares mode with charges follows weights", async () => {
    await expect(actions.addGroupExpenseForm(form({
      groupId: group.id, description: `Comp group dinner ${suffix}`, amount: "128.50", currency: "USD",
      paidById: userA.id, participantIds: [userA.id, userB.id, userC.id],
      mode: "shares", composition: "1",
      [`share_${userA.id}`]: "2", [`share_${userB.id}`]: "1", [`share_${userC.id}`]: "1",
      scannedItems: JSON.stringify([
        { description: "Steak", amountInCents: 6000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountInCents: 4000, assignedToUserIds: [] },
      ]),
      charges: JSON.stringify([
        { kind: "tax", label: "Tax", amountInCents: 850, allocation: "inherit", selectedUserIds: [], source: "ocr" },
        { kind: "tip", label: "Tip", amountInCents: 2000, allocation: "inherit", selectedUserIds: [], source: "manual" },
      ]),
      idempotencyKey: `comp360-${suffix}-group`,
    }))).rejects.toThrow(/NEXT_REDIRECT \/groups\//);
    const e = await prisma.expense.findFirst({
      where: { description: `Comp group dinner ${suffix}` },
      include: { splits: true },
    });
    expect(e.groupId).toBe(group.id);
    expect(e.splitMode).toBe("shares");
    expect(e.splits.find((x: { userId: string }) => x.userId === userA.id).amountOwedInCents).toBe(6425);
    expect(e.splits.find((x: { userId: string }) => x.userId === userA.id).taxInCents).toBe(425);
  }, 30000);

  it("API: legacy splitByItems unchanged; composition create additive", async () => {
    const legacyRes = await ledger.createFriendExpense(userA, {
      description: `Comp legacy ${suffix}`, amountCents: 3000, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }],
      items: [
        { description: "Latte", amountCents: 600, assignedToUserIds: [userB.id] },
        { description: "Sandwich", amountCents: 1400, assignedToUserIds: [] },
      ],
      splitByItems: true,
    });
    const legacy = (await legacyRes.json()).expense;
    // Equal remainder: A 700+500, B 600+700+500.
    expect(legacy.participants.find((x: { id: string }) => x.id === userA.id).amountOwedCents).toBe(1200);
    expect(legacy.participants.find((x: { id: string }) => x.id === userB.id).amountOwedCents).toBe(1800);

    const compRes = await ledger.createFriendExpense(userA, {
      description: `Comp api ${suffix}`, amountCents: 12850, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }, { userId: userC.id }],
      splitMode: "items",
      items: [
        { description: "Steak", amountCents: 6000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountCents: 2000, assignedToUserIds: [userB.id] },
        { description: "Pasta", amountCents: 2000, assignedToUserIds: [userC.id] },
      ],
      charges: [
        { kind: "tax", amountCents: 850 },
        { kind: "tip", amountCents: 2000 },
      ],
    });
    const comp = (await compRes.json()).expense;
    expect(comp.splitMode).toBe("items");
    expect(comp.charges).toHaveLength(2);
    expect(comp.participants.find((x: { id: string }) => x.id === userA.id).breakdown.taxCents).toBe(510);
    expect(comp.composition).toMatchObject({ itemsSubtotalCents: 10000, chargesTotalCents: 2850, totalCents: 12850 });
    expect(comp.receipts).toEqual([]);
  }, 30000);

  it("add tip after save with settlements: delta, notification, idempotent retry, version guard", async () => {
    const created = await ledger.createFriendExpense(userA, {
      description: `Comp tip later ${suffix}`, amountCents: 10000, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }],
      splitMode: "items",
      items: [
        { description: "Steak", amountCents: 6000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountCents: 4000, assignedToUserIds: [userB.id] },
      ],
      charges: [],
    });
    const expense = (await created.json()).expense;
    // A settlement already exists in scope.
    await prisma.settlement.create({
      data: {
        fromUserId: userB.id, toUserId: userA.id, amountInCents: 4000,
        currency: "USD", status: "CONFIRMED", recordedById: userB.id,
      },
    });
    const key = `comp360-${suffix}-tip`;
    const res = await ledger.addTip(userA, expense.id, {
      tipPercent: 20, tipBasis: "subtotal", baseVersion: expense.version, idempotencyKey: key,
    });
    const body = await res.json();
    expect(body.settlementsAlreadyExist).toBe(true);
    expect(body.expense.amountCents).toBe(12000);
    // Tip 2000 follows items 60/40.
    expect(body.deltas.find((d: { userId: string }) => d.userId === userA.id).deltaCents).toBe(1200);
    expect(body.deltas.find((d: { userId: string }) => d.userId === userB.id).deltaCents).toBe(800);
    expect(body.expense.charges.find((c: { kind: string }) => c.kind === "tip").amountCents).toBe(2000);
    const activity = await prisma.activity.findFirst({
      where: { type: "expense_tip_added", userId: userA.id },
      orderBy: { createdAt: "desc" },
    });
    expect(activity).toBeTruthy();

    // Retry with the same key replays; tip is not doubled.
    const retry = await ledger.addTip(userA, expense.id, {
      tipPercent: 20, tipBasis: "subtotal", baseVersion: expense.version, idempotencyKey: key,
    });
    const retryBody = await retry.json();
    expect(retryBody.replayed).toBe(true);
    expect(retryBody.expense.amountCents).toBe(12000);

    // Stale base version with a fresh key is a readable conflict.
    await expect(ledger.addTip(userA, expense.id, {
      tipCents: 500, tipAction: "additional",
      baseVersion: expense.version, idempotencyKey: `comp360-${suffix}-tip2`,
    })).rejects.toMatchObject({ status: 409, code: "expense_version_conflict" });

    // A tip already exists: a bare second add-tip is refused and
    // changes nothing, even for the payer.
    await expect(ledger.addTip(userA, expense.id, { tipCents: 100 }))
      .rejects.toMatchObject({ status: 409, code: "tip_already_present" });
    expect((await prisma.expense.findUnique({ where: { id: expense.id } })).amountInCents).toBe(12000);

    // Participants are view-only for tip; a stranger cannot see it.
    await expect(ledger.addTip(userB, expense.id, { tipCents: 100, tipAction: "additional" }))
      .rejects.toMatchObject({ status: 403, code: "payer_only" });
    await expect(ledger.addTip(userC, expense.id, { tipCents: 100 }))
      .rejects.toMatchObject({ status: 404 });

    // The payer may deliberately add more, then deliberately replace.
    const additional = await ledger.addTip(userA, expense.id, {
      tipCents: 100, tipAction: "additional",
    });
    const additionalBody = await additional.json();
    expect(additionalBody.expense.amountCents).toBe(12100);
    expect(additionalBody.expense.charges.find((c: { kind: string }) => c.kind === "tip").amountCents).toBe(2100);
    const replacedTip = await ledger.addTip(userA, expense.id, {
      tipCents: 1800, tipAction: "replace",
    });
    const replacedBody = await replacedTip.json();
    expect(replacedBody.expense.amountCents).toBe(11800);
    expect(replacedBody.expense.charges.filter((c: { kind: string }) => c.kind === "tip"))
      .toEqual([expect.objectContaining({ amountCents: 1800 })]);

    // Web form mirrors the API: participant refused, payer bare
    // submit refused, explicit replacement succeeds.
    await asUser(userB);
    await expect(actions.addTipForm(form({
      expenseId: expense.id, tipAmount: "1.00", tipAction: "additional",
    }))).rejects.toThrow(/expense_payer_only/);
    await asUser(userA);
    await expect(actions.addTipForm(form({
      expenseId: expense.id, tipAmount: "1.00",
    }))).rejects.toThrow(/tip_already_present/);
    expect((await prisma.expense.findUnique({ where: { id: expense.id } })).amountInCents).toBe(11800);
    await expect(actions.addTipForm(form({
      expenseId: expense.id, tipAmount: "20.00", tipAction: "replace",
      idempotencyKey: `comp360-${suffix}-web-replace-tip`,
    }))).rejects.toThrow(/tip_added/);
    const webReplaced = await prisma.expense.findUnique({
      where: { id: expense.id }, include: { charges: true },
    });
    expect(webReplaced.amountInCents).toBe(12000);
    expect(webReplaced.charges.find((c: { kind: string }) => c.kind === "tip").amountInCents).toBe(2000);
  }, 30000);

  it("edit recompose + two-receipt upload roles + payer-only receipt guard", async () => {
    const created = await ledger.createFriendExpense(userA, {
      description: `Comp edit ${suffix}`, amountCents: 5000, currency: "USD",
      participants: [{ userId: userA.id }, { userId: userB.id }],
      mode: "equal",
    });
    const expense = (await created.json()).expense;

    // Participants cannot recompose through web edit, API recompose,
    // API composition patch, legacy money patch, or item creation.
    // Metadata-only API patch remains available.
    const editFields = {
      expenseId: expense.id, description: `Comp edit ${suffix}`, category: "General",
      date: "2027-01-01", notes: "", currency: "USD", amount: "66.00",
      paidById: userA.id, participantIds: [userA.id, userB.id],
      mode: "items", composition: "1", baseVersion: String(expense.version),
      scannedItems: JSON.stringify([
        { description: "Steak", amountInCents: 4000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountInCents: 2000, assignedToUserIds: [userB.id] },
      ]),
      charges: JSON.stringify([
        { kind: "tip", label: "Tip", amountInCents: 600, allocation: "inherit", selectedUserIds: [], source: "manual" },
      ]),
    };
    await asUser(userB);
    await expect(actions.editExpenseForm(form({
      ...editFields, idempotencyKey: `comp360-${suffix}-edit-participant`,
    }))).rejects.toThrow(/expense_payer_only/);
    await expect(ledger.recompose(userB, expense.id, {
      amountCents: 6600, splitMode: "items",
      participants: [{ userId: userA.id }, { userId: userB.id }],
      items: [
        { description: "Steak", amountCents: 4000, assignedToUserIds: [userA.id] },
        { description: "Salad", amountCents: 2000, assignedToUserIds: [userB.id] },
      ],
      charges: [{ kind: "tip", amountCents: 600 }],
    })).rejects.toMatchObject({ status: 403, code: "payer_only" });
    await expect(ledger.patchExpense(userB, expense.id, {
      splitMode: "equal", charges: [{ kind: "tip", amountCents: 600 }],
    })).rejects.toMatchObject({ status: 403, code: "payer_only" });
    await expect(ledger.patchExpense(userB, expense.id, { amountCents: 6600 }))
      .rejects.toMatchObject({ status: 403, code: "payer_only" });
    await expect(ledger.addItem(userB, expense.id, {
      description: "Sneaky", amountCents: 100, assignedToUserIds: [userB.id],
    })).rejects.toMatchObject({ status: 403, code: "payer_only" });
    const metadata = await ledger.patchExpense(userB, expense.id, { notes: "Participant note" });
    expect((await metadata.json()).expense.notes).toBe("Participant note");
    expect((await prisma.expense.findUnique({ where: { id: expense.id } })).amountInCents).toBe(5000);

    // The payer recomposes to items + tip through the edit form.
    await asUser(userA);
    await expect(actions.editExpenseForm(form({
      ...editFields, notes: "Participant note",
      idempotencyKey: `comp360-${suffix}-edit`,
    }))).rejects.toThrow(/NEXT_REDIRECT \/dashboard/);
    const edited = await prisma.expense.findUnique({
      where: { id: expense.id }, include: { splits: true, charges: true },
    });
    expect(edited.amountInCents).toBe(6600);
    expect(edited.splitMode).toBe("items");
    expect(edited.splits.find((x: { userId: string }) => x.userId === userA.id).amountOwedInCents).toBe(4400);
    expect(edited.version).toBe(expense.version + 1);

    // Non-payer cannot manage receipts.
    const uploadAs = async (user: { id: string }, role: string, bytes: Buffer) => {
      const fd = new FormData();
      fd.set("receipt", new File([new Uint8Array(bytes)], "r.png", { type: "image/png" }));
      fd.set("role", role);
      return ledger.uploadReceipt(user, expense.id, new Request("http://localhost/upload", { method: "POST", body: fd }));
    };
    await expect(uploadAs(userB, "itemized", PNG)).rejects.toMatchObject({ status: 403, code: "payer_only" });
    const first = await (await uploadAs(userA, "itemized", PNG)).json();
    expect(first.receipt.role).toBe("itemized");
    const second = await (await uploadAs(userA, "signed_slip", PNG2)).json();
    expect(second.expense.receipts.map((r: { role: string }) => r.role).sort())
      .toEqual(["itemized", "signed_slip"]);
    // Replacing the itemized photo leaves the slip in place.
    const replaced = await (await uploadAs(userA, "itemized", Buffer.concat([PNG, Buffer.from([1])]))).json();
    expect(replaced.expense.receipts).toHaveLength(2);
    expect(replaced.expense.receipts.some((r: { role: string }) => r.role === "signed_slip")).toBe(true);
    await asUser(userA);
  }, 30000);
});
