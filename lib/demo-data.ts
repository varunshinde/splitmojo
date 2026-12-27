// Admin demo-data generator (/admin/demo).
//
// Builds a labeled, removable set of demo rows around one real target
// user: demo friends, groups, expenses, settlements, multi-currency
// rows, backdated Insights history, and activity/feedback/default-split
// extras. Every generated row is recorded in the DemoRow manifest of
// its DemoBatch, and removal deletes manifest rows only, in FK order,
// in one transaction. The target user is never in the manifest.
//
// Safety rules:
// - Demo users are inserted directly with an unusable password hash and
//   @example.com addresses. No email or notification is ever sent.
// - One active batch per target per kind: generating kinds that overlap
//   an existing active (not removed) batch for the same target is
//   refused, so batches never stack ambiguously. Remove the old batch
//   first, or pick non-overlapping kinds.
// - Removal refuses if rows outside the manifest now reference the demo
//   rows (e.g. the target added a real expense with a demo friend), so
//   real data can never be cascade-deleted by a demo removal.
// - Per-batch caps keep a batch small (see MAX_MANIFEST_ROWS).
//
// This module is Prisma-free at import time (the client is passed in)
// so the admin form can reuse the kind list, presets, and row-count
// preview in the browser.
import { computeSplit, itemizedSplits } from "./splits";

export const DEMO_KINDS = [
  { key: "friends", label: "Demo friends", blurb: "6 labeled demo people, friended with the target" },
  { key: "groups", label: "Groups", blurb: "3 demo groups (trip, apartment, dinner club) with members" },
  { key: "expenses", label: "Expenses", blurb: "18 recent expenses: every split mode, categories, one itemized, one voided" },
  { key: "settlements", label: "Settlements", blurb: "Confirmed and pending settlements, friend and group scope" },
  { key: "multiCurrency", label: "Multi-currency", blurb: "EUR, GBP, INR and JPY expenses plus foreign-currency settlements" },
  { key: "insights", label: "Insights history", blurb: "36 expenses backdated across the last 6 months" },
  { key: "extras", label: "Activity, feedback, default splits", blurb: "Feed entries, 2 feedback rows, default-split rules" },
] as const;

export type DemoKind = (typeof DEMO_KINDS)[number]["key"];
const KIND_KEYS = DEMO_KINDS.map((k) => k.key) as DemoKind[];

export const DEMO_PRESETS: { key: string; label: string; kinds: DemoKind[] }[] = [
  { key: "light", label: "Light", kinds: ["friends", "groups", "expenses"] },
  { key: "full", label: "Full", kinds: [...KIND_KEYS] },
  { key: "insights", label: "Insights-heavy", kinds: ["friends", "groups", "expenses", "multiCurrency", "insights", "extras"] },
];

export const MAX_MANIFEST_ROWS = 600;
const DEMO_FRIEND_COUNT = 6;
// Participant index 0 is always the target user; 1..6 are demo friends.
const GROUP_MEMBERS: number[][] = [
  [0, 1, 2, 3],
  [0, 4, 5],
  [0, 1, 3, 4, 6],
];
const GROUP_DEFS = [
  { name: "Weekend Trip (demo)", type: "trip" },
  { name: "Maple Street Apartment (demo)", type: "apartment" },
  { name: "Dinner Club (demo)", type: "other" },
];
const DEMO_NAMES = ["Ava", "Ben", "Cleo", "Dev", "Mira", "Sam"];

export class DemoDataError extends Error {}

/** Dependent kinds pull in the friends/groups they need. */
export function normalizeKinds(input: readonly string[]): DemoKind[] {
  const kinds = new Set<DemoKind>(KIND_KEYS.filter((k) => input.includes(k)));
  if (kinds.size === 0) throw new DemoDataError("Pick at least one kind of demo data.");
  const needsFriends: DemoKind[] = ["groups", "expenses", "settlements", "multiCurrency", "insights", "extras"];
  if (needsFriends.some((k) => kinds.has(k))) kinds.add("friends");
  const needsGroups: DemoKind[] = ["expenses", "multiCurrency", "insights", "extras"];
  if (needsGroups.some((k) => kinds.has(k))) kinds.add("groups");
  return KIND_KEYS.filter((k) => kinds.has(k));
}

// Deterministic RNG (mulberry32) so a given kind set always plans the
// same amounts, dates, and templates.
function rng(seedText: string) {
  let h = 2166136261;
  for (const c of seedText) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ExpenseSpec {
  description: string;
  category: string;
  amountInCents: number;
  currency: string;
  payer: number;
  participants: number[];
  group: number | null;
  mode: "equal" | "exact" | "percentage" | "shares";
  daysAgo: number;
  voided?: boolean;
  items?: { description: string; amountInCents: number; assigned: number[] }[];
}
interface SettlementSpec {
  from: number; to: number; amountInCents: number; currency: string;
  status: "CONFIRMED" | "PENDING"; group: number | null; daysAgo: number;
}

const EXPENSE_TEMPLATES: [string, string, number][] = [
  ["Groceries run (demo)", "Groceries", 8640],
  ["Team lunch (demo)", "Dining out", 5425],
  ["Coffee and pastries (demo)", "Coffee", 2375],
  ["Airport taxi (demo)", "Taxi & rideshare", 4800],
  ["Cabin groceries (demo)", "Groceries", 13210],
  ["Movie night tickets (demo)", "Movies", 3600],
  ["Electricity bill (demo)", "Utilities", 11840],
  ["Internet bill (demo)", "Utilities", 6999],
  ["Farmers market haul (demo)", "Groceries", 4515],
  ["Sushi dinner (demo)", "Dining out", 9275],
  ["Concert tickets (demo)", "Entertainment", 15000],
  ["Cleaning supplies (demo)", "Home", 3890],
  ["Train passes (demo)", "Transportation", 7600],
  ["Birthday cake (demo)", "Gifts", 4200],
  ["Streaming bundle (demo)", "Subscriptions", 2999],
  ["Board game night snacks (demo)", "Food & drink", 3350],
  ["Hotel deposit (demo)", "Hotel", 21000],
  ["Duplicate charge, voided (demo)", "General", 5000],
];
const INSIGHT_TEMPLATES: [string, string, number][] = [
  ["Weekly groceries (demo)", "Groceries", 9200],
  ["Rent share (demo)", "Rent", 145000],
  ["Dinner out (demo)", "Dining out", 6800],
  ["Coffee (demo)", "Coffee", 1850],
  ["Utilities (demo)", "Utilities", 10400],
  ["Weekend trip fuel (demo)", "Car", 5700],
];

function expenseSpecs(kinds: DemoKind[], rand: () => number): ExpenseSpec[] {
  const specs: ExpenseSpec[] = [];
  const modes: ExpenseSpec["mode"][] = ["equal", "percentage", "shares", "exact"];
  if (kinds.includes("expenses")) {
    EXPENSE_TEMPLATES.forEach(([description, category, base], i) => {
      const group = i % 3 === 2 ? null : i % 3;
      const pool = group === null ? [0, 1 + (i % 6), 1 + ((i + 2) % 6)] : GROUP_MEMBERS[group];
      const participants = [...new Set(pool)];
      const payer = participants[i % participants.length];
      const spec: ExpenseSpec = {
        description, category, currency: "USD",
        amountInCents: base + Math.floor(rand() * 400),
        payer, participants, group,
        mode: modes[i % modes.length],
        daysAgo: 1 + Math.floor(rand() * 44),
        voided: i === EXPENSE_TEMPLATES.length - 1,
      };
      if (i === 2) {
        // Itemized receipt: items cover part of the total, the rest
        // (tax/tip) is shared by everyone via itemizedSplits.
        const total = spec.amountInCents;
        spec.items = [
          { description: "Shared starter (demo)", amountInCents: Math.floor(total * 0.3), assigned: participants.slice(0, 2) },
          { description: "Main course (demo)", amountInCents: Math.floor(total * 0.4), assigned: [participants[0]] },
          { description: "Dessert (demo)", amountInCents: Math.floor(total * 0.15), assigned: participants.slice(1) },
        ];
      }
      specs.push(spec);
    });
  }
  if (kinds.includes("multiCurrency")) {
    const foreign: [string, string, number, string][] = [
      ["Paris bistro dinner (demo)", "Dining out", 8450, "EUR"],
      ["London theatre tickets (demo)", "Entertainment", 9600, "GBP"],
      ["Delhi family dinner (demo)", "Dining out", 320000, "INR"],
      ["Tokyo ramen crawl (demo)", "Dining out", 6800, "JPY"],
      ["Berlin museum passes (demo)", "Travel", 4200, "EUR"],
      ["Edinburgh taxi (demo)", "Taxi & rideshare", 2850, "GBP"],
    ];
    foreign.forEach(([description, category, amountInCents, currency], i) => {
      const group = i % 2 === 0 ? 0 : null;
      const participants = group === null ? [0, 1 + (i % 6)] : GROUP_MEMBERS[0];
      specs.push({
        description, category, amountInCents, currency,
        payer: participants[i % participants.length], participants, group,
        mode: "equal", daysAgo: 2 + i * 3,
      });
    });
  }
  if (kinds.includes("insights")) {
    for (let month = 5; month >= 0; month--) {
      INSIGHT_TEMPLATES.forEach(([description, category, base], i) => {
        const group = i % 2 === 0 ? 1 : null;
        const participants = group === null ? [0, 1 + ((month + i) % 6)] : GROUP_MEMBERS[1];
        specs.push({
          description, category, currency: "USD",
          amountInCents: base + Math.floor(rand() * Math.max(200, base / 10)),
          payer: participants[(month + i) % participants.length], participants, group,
          mode: "equal",
          daysAgo: month * 30 + 2 + i * 4,
        });
      });
    }
  }
  return specs;
}

function settlementSpecs(kinds: DemoKind[]): SettlementSpec[] {
  const specs: SettlementSpec[] = [];
  if (kinds.includes("settlements")) {
    specs.push(
      { from: 1, to: 0, amountInCents: 2500, currency: "USD", status: "CONFIRMED", group: null, daysAgo: 6 },
      { from: 0, to: 2, amountInCents: 1875, currency: "USD", status: "CONFIRMED", group: 0, daysAgo: 12 },
      { from: 4, to: 0, amountInCents: 4200, currency: "USD", status: "CONFIRMED", group: 1, daysAgo: 20 },
      { from: 0, to: 3, amountInCents: 960, currency: "USD", status: "PENDING", group: null, daysAgo: 1 },
      { from: 5, to: 0, amountInCents: 1540, currency: "USD", status: "PENDING", group: null, daysAgo: 0 },
      { from: 6, to: 0, amountInCents: 3100, currency: "USD", status: "CONFIRMED", group: 2, daysAgo: 30 },
    );
  }
  if (kinds.includes("multiCurrency")) {
    specs.push(
      { from: 2, to: 0, amountInCents: 2200, currency: "EUR", status: "CONFIRMED", group: 0, daysAgo: 9 },
      { from: 0, to: 1, amountInCents: 1800, currency: "GBP", status: "CONFIRMED", group: null, daysAgo: 15 },
    );
  }
  return specs;
}

export interface DemoPlan {
  kinds: DemoKind[];
  expenses: ExpenseSpec[];
  settlements: SettlementSpec[];
  counts: Record<string, number>;
  totalRows: number;
}

export function planDemoBatch(input: readonly string[]): DemoPlan {
  const kinds = normalizeKinds(input);
  const rand = rng(`demo:${kinds.join(",")}`);
  const expenses = expenseSpecs(kinds, rand);
  const settlements = settlementSpecs(kinds);
  const counts: Record<string, number> = {};
  const add = (table: string, n: number) => { if (n > 0) counts[table] = (counts[table] ?? 0) + n; };
  if (kinds.includes("friends")) {
    add("User", DEMO_FRIEND_COUNT);
    add("Friendship", DEMO_FRIEND_COUNT + 2); // target-demo + 2 demo-demo
  }
  if (kinds.includes("groups")) {
    add("Group", GROUP_DEFS.length);
    add("GroupMember", GROUP_MEMBERS.reduce((a, m) => a + m.length, 0));
  }
  add("Expense", expenses.length);
  add("ExpenseSplit", expenses.reduce((a, e) => a + e.participants.length, 0));
  add("ExpenseItem", expenses.reduce((a, e) => a + (e.items?.length ?? 0), 0));
  add("Settlement", settlements.length);
  if (kinds.includes("extras")) {
    add("Activity", 10);
    add("Feedback", 2);
    add("DefaultSplit", 3);
  }
  const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
  if (totalRows > MAX_MANIFEST_ROWS) {
    throw new DemoDataError(`Demo batch would create ${totalRows} rows, over the ${MAX_MANIFEST_ROWS}-row cap.`);
  }
  return { kinds, expenses, settlements, counts, totalRows };
}

/** A target must be a real, claimed account: no placeholders, tombstones, or demo users. */
export function isEligibleDemoTarget(u: {
  email: string; name: string; isPlaceholder: boolean; passwordHash: string | null;
}): boolean {
  return (
    !u.isPlaceholder &&
    !!u.passwordHash &&
    u.passwordHash !== DEMO_PASSWORD_HASH &&
    !u.email.toLowerCase().endsWith("@example.com") &&
    !u.email.toLowerCase().includes("@deleted.") &&
    u.name !== "Deleted user" &&
    !u.name.endsWith("(demo)")
  );
}

// Not a bcrypt hash: password comparison can never succeed against it.
export const DEMO_PASSWORD_HASH = "!demo-account-no-login";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export async function generateDemoBatch(
  prisma: Db,
  opts: { targetUserId: string; adminId: string; kinds: readonly string[]; now?: Date },
): Promise<{ batchId: string; kinds: DemoKind[]; counts: Record<string, number>; totalRows: number }> {
  const plan = planDemoBatch(opts.kinds);
  const now = opts.now ?? new Date();
  const day = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);

  return prisma.$transaction(async (tx: Db) => {
    const target = await tx.user.findUnique({ where: { id: opts.targetUserId } });
    if (!target) throw new DemoDataError("That target user no longer exists.");
    if (!isEligibleDemoTarget(target)) {
      throw new DemoDataError("Demo data can only be added to a real, claimed account (not a placeholder, deleted, or demo user).");
    }
    const active = await tx.demoBatch.findMany({
      where: { targetUserId: target.id, removedAt: null },
      select: { id: true, kinds: true },
    });
    for (const batch of active) {
      const existing = Array.isArray(batch.kinds) ? (batch.kinds as string[]) : [];
      const overlap = plan.kinds.filter((k) => existing.includes(k));
      if (overlap.length > 0) {
        throw new DemoDataError(
          `This user already has an active demo batch covering: ${overlap.join(", ")}. Remove that batch first, or pick kinds that do not overlap.`,
        );
      }
    }

    const batch = await tx.demoBatch.create({
      data: { targetUserId: target.id, createdByAdminId: opts.adminId, kinds: plan.kinds },
    });
    const manifest: { table: string; rowId: string }[] = [];
    const record = (table: string, rowId: string) => manifest.push({ table, rowId });
    // Preassigned ids + createMany per table: a full batch is ~10
    // queries, not ~300 sequential inserts (serverless time limits).
    const newId = () => globalThis.crypto.randomUUID().replace(/-/g, "");

    // Demo friends (index 0 = target, 1..6 = demo users).
    const people: string[] = [target.id];
    if (plan.kinds.includes("friends")) {
      const users = DEMO_NAMES.map((name, i) => ({
        id: newId(),
        name: `${name} (demo)`,
        email: `demo-${batch.id.slice(-8).toLowerCase()}-${i + 1}@example.com`,
        passwordHash: DEMO_PASSWORD_HASH,
        emailVerifiedAt: now,
        createdAt: day(180 - i * 7),
      }));
      await tx.user.createMany({ data: users });
      for (const u of users) { people.push(u.id); record("User", u.id); }
      const pairs: [number, number][] = [
        ...DEMO_NAMES.map((_, i) => [0, i + 1] as [number, number]),
        [1, 2], [3, 4],
      ];
      const friendships = pairs.map(([x, y]) => {
        const [a, b] = people[x] < people[y] ? [people[x], people[y]] : [people[y], people[x]];
        return { id: newId(), userAId: a, userBId: b, status: "ACCEPTED", requestedById: people[x], createdAt: day(90) };
      });
      await tx.friendship.createMany({ data: friendships });
      for (const f of friendships) record("Friendship", f.id);
    }

    const groupIds: (string | null)[] = [null, null, null];
    if (plan.kinds.includes("groups")) {
      const groups = GROUP_DEFS.map((def, g) => ({
        id: newId(), name: def.name, type: def.type, createdAt: day(120 - g * 15),
      }));
      await tx.group.createMany({ data: groups });
      const members: Record<string, unknown>[] = [];
      groups.forEach((group, g) => {
        groupIds[g] = group.id;
        record("Group", group.id);
        for (const member of GROUP_MEMBERS[g]) {
          members.push({ userId: people[member], groupId: group.id, status: "MEMBER", joinedAt: day(110 - g * 15) });
          record("GroupMember", `${people[member]}|${group.id}`);
        }
      });
      await tx.groupMember.createMany({ data: members });
    }

    const expenseRows: Record<string, unknown>[] = [];
    const splitRows: Record<string, unknown>[] = [];
    const itemRows: Record<string, unknown>[] = [];
    for (const spec of plan.expenses) {
      const participantIds = spec.participants.map((p) => people[p]);
      let shares;
      if (spec.items) {
        shares = itemizedSplits(
          spec.amountInCents,
          spec.items.map((it) => ({ amountInCents: it.amountInCents, assignedToUserIds: it.assigned.map((p) => people[p]) })),
          participantIds,
        );
      } else if (spec.mode === "percentage") {
        const weights = [50, 30, 20, 0, 0].slice(0, participantIds.length);
        const rest = 100 - weights.reduce((a, b) => a + b, 0);
        weights[0] += rest;
        shares = computeSplit(spec.amountInCents, "percentage",
          participantIds.map((userId, i) => ({ userId, percentage: weights[i] })));
      } else if (spec.mode === "shares") {
        shares = computeSplit(spec.amountInCents, "shares",
          participantIds.map((userId, i) => ({ userId, shares: i === 0 ? 2 : 1 })));
      } else if (spec.mode === "exact") {
        const equal = computeSplit(spec.amountInCents, "equal", participantIds);
        if (equal.length > 1 && equal[1].amountOwedInCents >= 100) {
          equal[0].amountOwedInCents += 100;
          equal[1].amountOwedInCents -= 100;
        }
        shares = computeSplit(spec.amountInCents, "exact", equal);
      } else {
        shares = computeSplit(spec.amountInCents, "equal", participantIds);
      }
      const expenseId = newId();
      expenseRows.push({
        id: expenseId,
        groupId: spec.group === null ? null : groupIds[spec.group],
        description: spec.description,
        amountInCents: spec.amountInCents,
        currency: spec.currency,
        paidById: people[spec.payer],
        category: spec.category,
        notes: "Demo data generated from the admin panel.",
        date: day(spec.daysAgo),
        createdAt: day(spec.daysAgo),
        voidedAt: spec.voided ? day(Math.max(0, spec.daysAgo - 1)) : null,
        voidedById: spec.voided ? target.id : null,
      });
      record("Expense", expenseId);
      for (const share of shares) {
        splitRows.push({ expenseId, userId: share.userId, amountOwedInCents: share.amountOwedInCents });
        record("ExpenseSplit", `${expenseId}|${share.userId}`);
      }
      for (const item of spec.items ?? []) {
        const itemId = newId();
        itemRows.push({
          id: itemId,
          expenseId,
          description: item.description,
          amountInCents: item.amountInCents,
          assignedToUserIds: item.assigned.map((p) => people[p]),
          assignedToUserId: item.assigned.length === 1 ? people[item.assigned[0]] : null,
        });
        record("ExpenseItem", itemId);
      }
    }
    if (expenseRows.length) await tx.expense.createMany({ data: expenseRows });
    if (splitRows.length) await tx.expenseSplit.createMany({ data: splitRows });
    if (itemRows.length) await tx.expenseItem.createMany({ data: itemRows });

    if (plan.settlements.length) {
      const settlements = plan.settlements.map((spec) => ({
        id: newId(),
        fromUserId: people[spec.from],
        toUserId: people[spec.to],
        amountInCents: spec.amountInCents,
        currency: spec.currency,
        status: spec.status,
        recordedById: people[spec.from],
        groupId: spec.group === null ? null : groupIds[spec.group],
        createdAt: day(spec.daysAgo),
      }));
      await tx.settlement.createMany({ data: settlements });
      for (const row of settlements) record("Settlement", row.id);
    }

    if (plan.kinds.includes("extras")) {
      const activities: Record<string, unknown>[] = [
        { groupId: groupIds[0], userId: people[1], type: "member_joined", message: "A member joined the group", data: {}, daysAgo: 100 },
        { groupId: groupIds[0], userId: target.id, type: "expense_added", message: "An expense was added", data: { description: "Cabin groceries (demo)" }, daysAgo: 40 },
        { groupId: null, userId: people[2], subjectId: target.id, type: "settlement", message: "A settlement was recorded", data: { verb: "confirmed", fromUserId: people[2] }, daysAgo: 12 },
        { groupId: groupIds[1], userId: people[4], type: "expense_added", message: "An expense was added", data: { description: "Electricity bill (demo)" }, daysAgo: 18 },
        { groupId: null, userId: target.id, subjectId: people[5], type: "settlement", message: "A settlement was recorded", data: { verb: "recorded", fromUserId: people[5] }, daysAgo: 1 },
        { groupId: groupIds[2], userId: people[3], type: "member_joined", message: "A member joined the group", data: {}, daysAgo: 80 },
        { groupId: groupIds[2], userId: people[6], type: "expense_added", message: "An expense was added", data: { description: "Sushi dinner (demo)" }, daysAgo: 8 },
        { groupId: null, userId: people[1], subjectId: target.id, type: "settlement", message: "A settlement was recorded", data: { verb: "confirmed", fromUserId: people[1] }, daysAgo: 6 },
        { groupId: groupIds[0], userId: people[3], type: "expense_voided", message: "An expense was voided", data: { description: "Duplicate charge, voided (demo)" }, daysAgo: 3 },
        { groupId: null, userId: target.id, subjectId: people[4], type: "settlement", message: "A settlement was recorded", data: { verb: "confirmed", fromUserId: people[4] }, daysAgo: 20 },
      ];
      const activityRows = activities.map(({ daysAgo, ...data }) => ({
        id: newId(), ...data, createdAt: day(daysAgo as number),
      }));
      await tx.activity.createMany({ data: activityRows });
      for (const row of activityRows) record("Activity", row.id);

      const feedback: [number, string, string][] = [
        [1, "idea", "Demo feedback: a monthly summary email would be handy. (demo)"],
        [3, "other", "Demo feedback: loving the coin dashboard. (demo)"],
      ];
      const feedbackRows = feedback.map(([who, category, message]) => ({
        id: newId(), userId: people[who], category, message, status: "OPEN", createdAt: day(5),
      }));
      await tx.feedback.createMany({ data: feedbackRows });
      for (const row of feedbackRows) record("Feedback", row.id);

      const defaults: Record<string, unknown>[] = [
        { userId: target.id, otherUserId: people[1], groupId: null, percentage: 60 },
        { userId: target.id, otherUserId: null, groupId: groupIds[1], percentage: 50 },
        { userId: people[2], otherUserId: target.id, groupId: null, percentage: 40 },
      ];
      const defaultRows = defaults.map((data) => ({ id: newId(), ...data }));
      await tx.defaultSplit.createMany({ data: defaultRows });
      for (const row of defaultRows) record("DefaultSplit", row.id);
    }

    await tx.demoRow.createMany({
      data: manifest.map((m) => ({ batchId: batch.id, table: m.table, rowId: m.rowId })),
    });
    const counts: Record<string, number> = {};
    for (const m of manifest) counts[m.table] = (counts[m.table] ?? 0) + 1;
    return { batchId: batch.id, kinds: plan.kinds, counts, totalRows: manifest.length };
  }, { timeout: 60_000 });
}

/**
 * Remove one batch: manifest rows only, FK order, one transaction.
 * Rows already gone are skipped. Refuses when non-manifest rows now
 * reference demo rows, because deleting would cascade into real data.
 * The batch row itself stays, marked removed, as the record.
 */
export async function removeDemoBatch(
  prisma: Db,
  batchId: string,
): Promise<{ alreadyRemoved: boolean; deleted: Record<string, number>; totalDeleted: number }> {
  return prisma.$transaction(async (tx: Db) => {
    const batch = await tx.demoBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new DemoDataError("That demo batch no longer exists.");
    if (batch.removedAt) return { alreadyRemoved: true, deleted: {}, totalDeleted: 0 };

    const manifest: { table: string; rowId: string }[] = await tx.demoRow.findMany({
      where: { batchId }, select: { table: true, rowId: true },
    });
    const ids = (table: string) => manifest.filter((m) => m.table === table).map((m) => m.rowId);
    const userIds = ids("User");
    const groupIds = ids("Group");
    const expenseIds = ids("Expense");
    if (userIds.includes(batch.targetUserId)) {
      throw new DemoDataError("Manifest unexpectedly contains the target user; refusing to remove.");
    }

    // Non-manifest references would be cascade-deleted or block the
    // delete. Count them and refuse with a clear message instead.
    const blockers: string[] = [];
    const check = async (label: string, count: Promise<number>) => {
      const n = await count;
      if (n > 0) blockers.push(`${n} ${label}`);
    };
    if (userIds.length) {
      await check("real expense(s) paid by a demo user",
        tx.expense.count({ where: { paidById: { in: userIds }, id: { notIn: expenseIds } } }));
      await check("real expense split(s) for a demo user",
        tx.expenseSplit.count({ where: { userId: { in: userIds }, expenseId: { notIn: expenseIds } } }));
      await check("real settlement(s) involving a demo user",
        tx.settlement.count({ where: { OR: [{ fromUserId: { in: userIds } }, { toUserId: { in: userIds } }], id: { notIn: ids("Settlement") } } }));
      await check("real group membership(s) for a demo user",
        tx.groupMember.count({ where: { userId: { in: userIds }, groupId: { notIn: groupIds } } }));
      await check("real friendship(s) for a demo user",
        tx.friendship.count({ where: { OR: [{ userAId: { in: userIds } }, { userBId: { in: userIds } }], id: { notIn: ids("Friendship") } } }));
      await check("real activity row(s) by a demo user",
        tx.activity.count({ where: { userId: { in: userIds }, id: { notIn: ids("Activity") } } }));
      await check("real feedback row(s) from a demo user",
        tx.feedback.count({ where: { userId: { in: userIds }, id: { notIn: ids("Feedback") } } }));
      await check("real default split(s) involving a demo user",
        tx.defaultSplit.count({ where: { OR: [{ userId: { in: userIds } }, { otherUserId: { in: userIds } }], id: { notIn: ids("DefaultSplit") } } }));
    }
    if (groupIds.length) {
      await check("real expense(s) in a demo group",
        tx.expense.count({ where: { groupId: { in: groupIds }, id: { notIn: expenseIds } } }));
      await check("real settlement(s) in a demo group",
        tx.settlement.count({ where: { groupId: { in: groupIds }, id: { notIn: ids("Settlement") } } }));
      await check("real activity row(s) in a demo group",
        tx.activity.count({ where: { groupId: { in: groupIds }, id: { notIn: ids("Activity") } } }));
      await check("real default split(s) for a demo group",
        tx.defaultSplit.count({ where: { groupId: { in: groupIds }, id: { notIn: ids("DefaultSplit") } } }));
      await check("real member(s) added to a demo group",
        tx.groupMember.count({ where: { groupId: { in: groupIds }, userId: { notIn: [...userIds, batch.targetUserId] } } }));
    }
    if (blockers.length) {
      throw new DemoDataError(
        `Cannot remove this demo batch yet: ${blockers.join(", ")} now reference the demo data. ` +
        "Remove or reassign those real rows first; nothing was deleted.",
      );
    }

    const deleted: Record<string, number> = {};
    const del = async (table: string, run: () => Promise<{ count: number }>) => {
      const { count } = await run();
      if (count > 0) deleted[table] = count;
    };
    // FK order: children before parents. deleteMany makes rows that
    // are already gone a no-op.
    await del("Activity", () => tx.activity.deleteMany({ where: { id: { in: ids("Activity") } } }));
    await del("Feedback", () => tx.feedback.deleteMany({ where: { id: { in: ids("Feedback") } } }));
    await del("DefaultSplit", () => tx.defaultSplit.deleteMany({ where: { id: { in: ids("DefaultSplit") } } }));
    await del("Settlement", () => tx.settlement.deleteMany({ where: { id: { in: ids("Settlement") } } }));
    await del("ExpenseItem", () => tx.expenseItem.deleteMany({ where: { id: { in: ids("ExpenseItem") } } }));
    const splitPairs = ids("ExpenseSplit").map((rowId) => {
      const [expenseId, userId] = rowId.split("|");
      return { expenseId, userId };
    });
    if (splitPairs.length) {
      await del("ExpenseSplit", () => tx.expenseSplit.deleteMany({ where: { OR: splitPairs } }));
    }
    await del("Expense", () => tx.expense.deleteMany({ where: { id: { in: expenseIds } } }));
    const memberPairs = ids("GroupMember").map((rowId) => {
      const [userId, groupId] = rowId.split("|");
      return { userId, groupId };
    });
    if (memberPairs.length) {
      await del("GroupMember", () => tx.groupMember.deleteMany({ where: { OR: memberPairs } }));
    }
    await del("Friendship", () => tx.friendship.deleteMany({ where: { id: { in: ids("Friendship") } } }));
    await del("Group", () => tx.group.deleteMany({ where: { id: { in: groupIds } } }));
    await del("User", () => tx.user.deleteMany({ where: { id: { in: userIds } } }));

    await tx.demoBatch.update({ where: { id: batchId }, data: { removedAt: new Date() } });
    const totalDeleted = Object.values(deleted).reduce((a, b) => a + b, 0);
    return { alreadyRemoved: false, deleted, totalDeleted };
  }, { timeout: 60_000 });
}
