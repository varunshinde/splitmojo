import { createHash } from "crypto";
import { prisma } from "./db";
import { storage } from "./storage";
import { assertCanUpload } from "./pro";
import { assertValidUpload } from "./validate";
import {
  composeSplit, normalizeCharges, splitDeltas,
  type ChargeInput, type CompositionItem, type CompositionMode, type CompositionResult,
} from "./composition";
import { mayEditExpense, type ExpenseParties } from "./expense-access";
import { expenseChanges, type ExpenseSnapshot } from "./expense-history";
import { findIdempotencyReplay, type IdempotencyClaim } from "./idempotency";

// Server-side bill composition (#360): persistence for charges,
// breakdowns, multi-receipt attachments, and recompose/add-tip edits.
// Pure math lives in lib/composition.ts; this module is the one place
// web actions and API v1 share so the two surfaces cannot drift.

export type ReceiptRole = "itemized" | "signed_slip" | "other";
export const RECEIPT_ROLES: ReceiptRole[] = ["itemized", "signed_slip", "other"];
export function parseReceiptRole(raw: unknown): ReceiptRole {
  return RECEIPT_ROLES.includes(raw as ReceiptRole) ? (raw as ReceiptRole) : "other";
}

export function receiptHash(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Charges from a form JSON field; malformed entries are dropped and
 *  selected ids filtered to participants (see normalizeCharge). */
export function parseChargesForm(raw: FormDataEntryValue | null, participantIds: string[]) {
  if (typeof raw !== "string" || !raw) return [];
  try {
    return normalizeCharges(JSON.parse(raw) as unknown, participantIds);
  } catch {
    return [];
  }
}

export function splitRows(expenseId: string, result: CompositionResult) {
  return result.splits.map((s) => ({
    expenseId,
    userId: s.userId,
    amountOwedInCents: s.amountOwedInCents,
    itemsInCents: s.breakdown.itemsInCents,
    taxInCents: s.breakdown.taxInCents,
    tipInCents: s.breakdown.tipInCents,
    feesInCents: s.breakdown.feesInCents,
    discountsInCents: s.breakdown.discountsInCents,
    unaccountedInCents: s.breakdown.unaccountedInCents,
  }));
}

export function chargeRows(expenseId: string, result: CompositionResult) {
  return result.charges.map((c, i) => ({
    expenseId,
    kind: c.kind,
    label: c.label,
    amountInCents: c.amountInCents,
    allocation: c.allocation,
    selectedUserIds: c.selectedUserIds,
    source: c.source,
    sortOrder: i,
  }));
}

export function itemRows(expenseId: string, items: CompositionItem[]) {
  return items.map((item) => ({
    expenseId,
    description: (item.description ?? "").slice(0, 200),
    amountInCents: item.amountInCents,
    assignedToUserIds: item.assignedToUserIds,
    assignedToUserId: item.assignedToUserIds.length === 1 ? item.assignedToUserIds[0] : null,
  }));
}

/** Everyone an activity line is about, so a line outside any group shows
 *  up in their feeds, including for someone an edit took off. */
const peopleOn = (...sides: { paidById: string; splits: { userId: string }[] }[]) => [
  ...new Set(sides.flatMap((e) => [e.paidById, ...e.splits.map((s) => s.userId)])),
];

export interface ReceiptFileInput {
  fileName: string;
  data: Buffer;
  mimeType?: string;
  role: ReceiptRole;
}

/**
 * Attach one or more receipt photos (itemized bill + signed slip) to
 * an expense. Anyone the expense involves may (R5 kept this to the
 * payer until everyone could edit); each photo counts against the
 * storage of whoever added it. Every file is validated and the combined
 * size quota-checked before anything is saved, so a two-photo save
 * never half-attaches. A file whose hash already sits on this expense
 * is skipped (rescanning the same slip cannot double-attach). The
 * legacy receiptId pointer tracks the primary photo for older code.
 */
export async function attachReceipts(
  me: { id: string; receiptStorageUsedBytes: bigint; receiptStorageQuotaBytes: bigint },
  expense: ExpenseParties & { id: string; groupId: string | null; description: string; voidedAt: Date | null; receiptId: string | null },
  files: ReceiptFileInput[],
  // `later` is a photo added to an expense that already stood, which the
  // expense's history should show.
  options: { replaceRole?: ReceiptRole | null; later?: boolean } = {},
) {
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (!mayEditExpense(me.id, expense)) throw new Error("only people on the expense can manage the receipt");
  const existing = await prisma.receipt.findMany({ where: { expenseId: expense.id } });
  const existingHashes = new Set(existing.map((r) => r.contentHash).filter(Boolean));
  const fresh: (ReceiptFileInput & { hash: string })[] = [];
  for (const file of files) {
    assertValidUpload(file.fileName, file.data, file.mimeType);
    const hash = receiptHash(file.data);
    if (existingHashes.has(hash) || fresh.some((f) => f.hash === hash)) continue;
    fresh.push({ ...file, hash });
  }
  // Re-uploading the identical photo to replace its own role is a
  // no-op keep, not a delete: the duplicate-skip above already
  // dropped it from `fresh`, so exclude it from replacement too.
  const freshHashes = new Set(files.map((f) => receiptHash(f.data)));
  const replaced = options.replaceRole
    ? existing.filter((r) => r.role === options.replaceRole &&
        !(r.contentHash && freshHashes.has(r.contentHash)))
    : [];
  const credits = bytesByOwner(replaced, expense.paidById);
  const newBytes = fresh.reduce((a, f) => a + BigInt(f.data.byteLength), 0n);
  assertCanUpload(me.receiptStorageUsedBytes - (credits.get(me.id) ?? 0n), newBytes, me.receiptStorageQuotaBytes);

  const saved: { filePath: string; fileSizeBytes: bigint; role: ReceiptRole; hash: string }[] = [];
  try {
    for (const file of fresh) {
      const stored = await storage.save(file.fileName, file.data);
      saved.push({ ...stored, role: file.role, hash: file.hash });
    }
  } catch (e) {
    for (const s of saved) await storage.remove(s.filePath).catch(() => {});
    throw e;
  }
  const created = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const s of saved) {
      rows.push(await tx.receipt.create({
        data: {
          filePath: s.filePath, fileSizeBytes: s.fileSizeBytes,
          expenseId: expense.id, role: s.role, contentHash: s.hash, uploadedById: me.id,
        },
      }));
    }
    if (replaced.length > 0) {
      await tx.receipt.deleteMany({ where: { id: { in: replaced.map((r) => r.id) } } });
    }
    // Legacy pointer: keep it on a surviving primary photo.
    const surviving = [
      ...existing.filter((r) => !replaced.some((x) => x.id === r.id)),
      ...rows,
    ];
    const primary =
      surviving.find((r) => r.id === expense.receiptId) ??
      surviving.find((r) => r.role === "itemized") ??
      surviving[0] ??
      null;
    await tx.expense.update({
      where: { id: expense.id },
      data: { receiptId: primary ? primary.id : null },
    });
    if (newBytes > 0n) {
      await tx.user.update({ where: { id: me.id }, data: { receiptStorageUsedBytes: { increment: newBytes } } });
    }
    await creditStorage(tx, credits);
    if (options.later && rows.length > 0) {
      await tx.activity.create({
        data: {
          groupId: expense.groupId, userId: me.id, type: "expense_receipt_added", subjectId: expense.paidById,
          expenseId: expense.id, message: `Receipt photo added to "${expense.description}"`,
          data: { description: expense.description, participantIds: peopleOn(expense) },
        },
      });
    }
    return rows;
  });
  for (const r of replaced) await storage.remove(r.filePath).catch(() => {});
  return created;
}

/** Bytes per person whose storage these photos count against. */
function bytesByOwner(receipts: { uploadedById: string | null; fileSizeBytes: bigint }[], payerId: string) {
  const bytes = new Map<string, bigint>();
  for (const r of receipts) {
    const owner = r.uploadedById ?? payerId;
    bytes.set(owner, (bytes.get(owner) ?? 0n) + r.fileSizeBytes);
  }
  return bytes;
}

/** Give storage back, never below zero. */
async function creditStorage(tx: Pick<typeof prisma, "user">, credits: Map<string, bigint>) {
  for (const [id, bytes] of credits) {
    await tx.user.updateMany({ where: { id }, data: { receiptStorageUsedBytes: { decrement: bytes } } });
    await tx.user.updateMany({ where: { id, receiptStorageUsedBytes: { lt: 0 } }, data: { receiptStorageUsedBytes: 0n } });
  }
}

/** Remove every receipt attachment (delete-expense path): files,
 *  rows, and the storage each of them took — not just the legacy
 *  pointer. */
export async function removeAllReceipts(expense: {
  id: string;
  paidById: string;
  receiptId: string | null;
}) {
  const receipts = await prisma.receipt.findMany({
    where: {
      OR: [
        { expenseId: expense.id },
        ...(expense.receiptId ? [{ id: expense.receiptId }] : []),
      ],
    },
  });
  if (receipts.length === 0) return 0;
  for (const r of receipts) await storage.remove(r.filePath).catch(() => {});
  await prisma.receipt.deleteMany({ where: { id: { in: receipts.map((r) => r.id) } } });
  await creditStorage(prisma, bytesByOwner(receipts, expense.paidById)).catch(() => {});
  return receipts.length;
}

/** Settlements already recorded between the payer and participants in
 *  this expense's scope/currency. Add-tip/recompose uses this for the
 *  delta-preview warning; it never blocks the edit. */
export async function settlementsExistFor(expense: {
  paidById: string;
  groupId: string | null;
  currency: string;
  splits: { userId: string }[];
}): Promise<boolean> {
  const others = expense.splits.map((s) => s.userId).filter((id) => id !== expense.paidById);
  if (others.length === 0) return false;
  const count = await prisma.settlement.count({
    where: {
      currency: expense.currency,
      groupId: expense.groupId,
      status: { in: ["PENDING", "CONFIRMED", "VOID_REQUESTED"] },
      OR: [
        { fromUserId: expense.paidById, toUserId: { in: others } },
        { toUserId: expense.paidById, fromUserId: { in: others } },
      ],
    },
  });
  return count > 0;
}

export class VersionConflictError extends Error {
  constructor() {
    super("this expense changed since you opened it — reload and try again");
    this.name = "VersionConflictError";
  }
}

export interface RecomposeInput {
  totalInCents: number;
  mode: CompositionMode;
  participantIds: string[];
  values?: Record<string, number>;
  shareWeights?: Record<string, number>;
  items: CompositionItem[];
  charges: ChargeInput[];
  /** Optimistic concurrency: the version the editor saw. Without one the
   *  edit still cannot land on top of a change made while it ran. */
  baseVersion?: number | null;
  metadata?: {
    description?: string;
    category?: string;
    date?: Date;
    notes?: string | null;
    currency?: string;
    paidById?: string;
  };
  activityType: string;
  activityMessage: string;
  /** More for the activity line than what changed. */
  activityData?: Record<string, string | number | boolean>;
  claim?: IdempotencyClaim | null;
  actorId: string;
}

/** An expense row as an edit starts from it. */
export type SavedComposition = Omit<ExpenseSnapshot, "items"> & {
  id: string;
  groupId: string | null;
  version: number;
  items: { description: string; amountInCents: number; assignedToUserIds: string[]; assignedToUserId: string | null }[];
};

/** The saved row as history compares it: one shape for an item's people. */
export function snapshotOf(expense: SavedComposition): ExpenseSnapshot {
  return {
    ...expense,
    items: expense.items.map((i) => ({
      ...i,
      assignedToUserIds: i.assignedToUserIds.length > 0 ? i.assignedToUserIds : i.assignedToUserId ? [i.assignedToUserId] : [],
    })),
  };
}

/** True when this exact edit already landed: the loser of a race with its
 *  own retry meets the winner's version, not a stranger's change. */
export async function editAlreadyLanded(actorId: string, claim: IdempotencyClaim | null | undefined): Promise<boolean> {
  return !!claim && !!(await findIdempotencyReplay(actorId, "expense", claim));
}

/**
 * Replace an expense's composition (items, charges, mode, total,
 * splits) in one transaction, guarded by base version when supplied
 * and carrying the edit's idempotency record in the same transaction.
 * Returns the composed result plus per-person deltas for the preview /
 * activity trail. Throws VersionConflictError on a stale base.
 */
export async function recomposeExpense(
  expense: SavedComposition,
  input: RecomposeInput,
) {
  const result = composeSplit({
    totalInCents: input.totalInCents,
    mode: input.mode,
    participantIds: input.participantIds,
    values: input.values,
    shareWeights: input.shareWeights,
    items: input.items,
    charges: input.charges,
  });
  if (result.splits.some((share) => share.amountOwedInCents < 0)) {
    throw new Error("items and charges exceed the total for someone — a share cannot be negative");
  }
  const deltas = splitDeltas(expense.splits, result.splits);
  const before = snapshotOf(expense);
  const after: ExpenseSnapshot = {
    ...before,
    ...input.metadata,
    amountInCents: input.totalInCents,
    splitMode: input.mode,
    splits: result.splits,
    items: input.items.map((i) => ({ ...i, description: i.description ?? "" })),
    charges: result.charges,
  };
  await prisma.$transaction(async (tx) => {
    const updated = await tx.expense.updateMany({
      where: {
        id: expense.id,
        voidedAt: null,
        version: input.baseVersion ?? expense.version,
      },
      data: {
        amountInCents: input.totalInCents,
        splitMode: input.mode,
        splitValues: input.values ?? undefined,
        version: { increment: 1 },
        ...(input.metadata ?? {}),
      },
    });
    if (updated.count !== 1) throw new VersionConflictError();
    await tx.expenseSplit.deleteMany({ where: { expenseId: expense.id } });
    await tx.expenseSplit.createMany({ data: splitRows(expense.id, result) });
    await tx.expenseItem.deleteMany({ where: { expenseId: expense.id } });
    if (input.items.length > 0) {
      await tx.expenseItem.createMany({ data: itemRows(expense.id, input.items) });
    }
    await tx.expenseCharge.deleteMany({ where: { expenseId: expense.id } });
    if (result.charges.length > 0) {
      await tx.expenseCharge.createMany({ data: chargeRows(expense.id, result) });
    }
    if (input.claim) {
      await tx.idempotencyRecord.create({
        data: {
          userId: input.actorId, kind: "expense", key: input.claim.key,
          payloadHash: input.claim.hash, resourceIds: [expense.id],
        },
      });
    }
    await tx.activity.create({
      data: {
        groupId: expense.groupId,
        userId: input.actorId,
        type: input.activityType,
        subjectId: expense.paidById,
        expenseId: expense.id,
        message: input.activityMessage,
        data: {
          ...input.activityData,
          description: after.description,
          ...expenseChanges(before, after),
          participantIds: peopleOn(before, after),
          expenseId: expense.id,
          splitMode: input.mode,
          totalInCents: input.totalInCents,
          deltas: deltas.filter((d) => d.deltaInCents !== 0),
        },
      },
    });
  });
  return { result, deltas };
}

export interface PlainEdit {
  actorId: string;
  baseVersion?: number | null;
  details: { description: string; category: string; date: Date; notes: string | null };
  /** Left out when only the details change. */
  money?: {
    amountInCents: number;
    currency: string;
    paidById: string;
    mode: string;
    values: Record<string, number>;
    splits: { userId: string; amountOwedInCents: number }[];
  };
}

/**
 * Save an edit that leaves items and charges alone: the details, and for
 * an expense without items its amount, payer and split. Guarded by the
 * version like a recompose. False when nothing was different, so a
 * repeated submit writes no second activity line and tells nobody.
 */
export async function savePlainEdit(expense: SavedComposition, edit: PlainEdit): Promise<boolean> {
  const { details, money } = edit;
  const before = snapshotOf(expense);
  const after: ExpenseSnapshot = {
    ...before,
    ...details,
    ...(money
      ? { amountInCents: money.amountInCents, currency: money.currency, paidById: money.paidById, splitMode: money.mode, splits: money.splits }
      : {}),
  };
  const changes = expenseChanges(before, after);
  const same = changes.changed.length === 0;
  if (edit.baseVersion != null && edit.baseVersion !== expense.version && !same) throw new VersionConflictError();
  if (same) return false;
  await prisma.$transaction(async (tx) => {
    const updated = await tx.expense.updateMany({
      where: { id: expense.id, voidedAt: null, version: expense.version },
      data: {
        ...details,
        version: { increment: 1 },
        ...(money
          ? {
              amountInCents: money.amountInCents, currency: money.currency, paidById: money.paidById,
              splitMode: money.mode, splitValues: money.values,
            }
          : {}),
      },
    });
    if (updated.count !== 1) throw new VersionConflictError();
    if (money) {
      await tx.expenseSplit.deleteMany({ where: { expenseId: expense.id } });
      await tx.expenseSplit.createMany({
        data: money.splits.map((s) => ({
          expenseId: expense.id, userId: s.userId, amountOwedInCents: s.amountOwedInCents,
          unaccountedInCents: s.amountOwedInCents,
        })),
      });
    }
    await tx.activity.create({
      data: {
        groupId: expense.groupId, userId: edit.actorId, type: "expense_edited", subjectId: after.paidById,
        expenseId: expense.id, message: `Expense "${after.description}" edited`,
        data: { description: after.description, ...changes, participantIds: peopleOn(before, after) },
      },
    });
  });
  return true;
}

/** Add one receipt line. Nobody's share moves until the items are applied,
 *  so the group feed stays quiet, but the expense's own history says who
 *  added it, and an editor with an older copy is told to reload. */
export async function saveItem(actorId: string, expense: { id: string; groupId: string | null }, item: { description: string; amountInCents: number; assignedToUserIds: string[] }) {
  const [created] = await prisma.$transaction([
    prisma.expenseItem.create({ data: itemRows(expense.id, [item])[0] }),
    prisma.expense.update({ where: { id: expense.id }, data: { version: { increment: 1 } } }),
    prisma.activity.create({ data: itemLine(actorId, expense, "expense_item_added", item.description) }),
  ]);
  return created;
}

export async function dropItem(actorId: string, expense: { id: string; groupId: string | null }, itemId: string): Promise<boolean> {
  const item = await prisma.expenseItem.findFirst({ where: { id: itemId, expenseId: expense.id } });
  if (!item) return false;
  await prisma.$transaction([
    prisma.expenseItem.deleteMany({ where: { id: itemId, expenseId: expense.id } }),
    prisma.expense.update({ where: { id: expense.id }, data: { version: { increment: 1 } } }),
    prisma.activity.create({ data: itemLine(actorId, expense, "expense_item_removed", item.description) }),
  ]);
  return true;
}

const itemLine = (actorId: string, expense: { id: string; groupId: string | null }, type: string, description: string) => ({
  groupId: expense.groupId, userId: actorId, type, expenseId: expense.id, message: "A receipt item was changed", data: { item: description },
});
