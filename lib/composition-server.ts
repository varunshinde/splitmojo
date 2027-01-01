import { createHash } from "crypto";
import { prisma } from "./db";
import { storage } from "./storage";
import { assertCanUpload } from "./pro";
import { assertValidUpload } from "./validate";
import {
  composeSplit, normalizeCharges, splitDeltas,
  type ChargeInput, type CompositionItem, type CompositionMode, type CompositionResult,
} from "./composition";
import type { IdempotencyClaim } from "./idempotency";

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

export interface ReceiptFileInput {
  fileName: string;
  data: Buffer;
  mimeType?: string;
  role: ReceiptRole;
}

/**
 * Attach one or more receipt photos (itemized bill + signed slip) to
 * an expense. Payer only (the receipt is the payer's evidence and the
 * quota is the payer's, R5). Every file is validated and the combined
 * size quota-checked before anything is saved, so a two-photo save
 * never half-attaches. A file whose hash already sits on this expense
 * is skipped (rescanning the same slip cannot double-attach). The
 * legacy receiptId pointer tracks the primary photo for older code.
 */
export async function attachReceipts(
  me: { id: string; receiptStorageUsedBytes: bigint; receiptStorageQuotaBytes: bigint },
  expense: { id: string; paidById: string; voidedAt: Date | null; receiptId: string | null },
  files: ReceiptFileInput[],
  options: { replaceRole?: ReceiptRole | null } = {},
) {
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) throw new Error("only the payer can manage the receipt");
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
  const replacedBytes = replaced.reduce((a, r) => a + r.fileSizeBytes, 0n);
  const newBytes = fresh.reduce((a, f) => a + BigInt(f.data.byteLength), 0n);
  assertCanUpload(me.receiptStorageUsedBytes - replacedBytes, newBytes, me.receiptStorageQuotaBytes);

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
          expenseId: expense.id, role: s.role, contentHash: s.hash,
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
    if (newBytes !== replacedBytes) {
      await tx.user.update({
        where: { id: me.id },
        data: { receiptStorageUsedBytes: { increment: newBytes - replacedBytes } },
      });
      await tx.user.updateMany({
        where: { id: me.id, receiptStorageUsedBytes: { lt: 0 } },
        data: { receiptStorageUsedBytes: BigInt(0) },
      });
    }
    return rows;
  });
  for (const r of replaced) await storage.remove(r.filePath).catch(() => {});
  return created;
}

/** Remove every receipt attachment (delete-expense path): files,
 *  rows, and the payer's quota credit, all of them — not just the
 *  legacy pointer. */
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
  const bytes = receipts.reduce((a, r) => a + r.fileSizeBytes, 0n);
  await prisma.receipt.deleteMany({ where: { id: { in: receipts.map((r) => r.id) } } });
  await prisma.user.update({
    where: { id: expense.paidById },
    data: { receiptStorageUsedBytes: { decrement: bytes } },
  }).catch(() => {});
  await prisma.user.updateMany({
    where: { id: expense.paidById, receiptStorageUsedBytes: { lt: 0 } },
    data: { receiptStorageUsedBytes: BigInt(0) },
  }).catch(() => {});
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
  /** Optimistic concurrency: the version the editor saw. */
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
  claim?: IdempotencyClaim | null;
  actorId: string;
}

/**
 * Replace an expense's composition (items, charges, mode, total,
 * splits) in one transaction, guarded by base version when supplied
 * and carrying the edit's idempotency record in the same transaction.
 * Returns the composed result plus per-person deltas for the preview /
 * activity trail. Throws VersionConflictError on a stale base.
 */
export async function recomposeExpense(
  expense: {
    id: string;
    groupId: string | null;
    paidById: string;
    version: number;
    splits: { userId: string; amountOwedInCents: number }[];
  },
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
  await prisma.$transaction(async (tx) => {
    const updated = await tx.expense.updateMany({
      where: {
        id: expense.id,
        ...(input.baseVersion != null ? { version: input.baseVersion } : {}),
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
        message: input.activityMessage,
        data: {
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
