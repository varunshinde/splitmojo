import { z } from "zod";
import type { User } from "./auth";
import { apiError, apiJson, paidShape, requireBearerUser, unauthorized } from "./api-v1";
import { areFriends, getMyExpense } from "./data";
import { prisma } from "./db";
import { assertCanUpload } from "./pro";
import { formatRateLine } from "./live-rates";
import { allocateScopes } from "./scopes";
import {
  canSettleWith,
  loadPairLedger,
  paidColumns,
  pairScopes,
  payInQuote,
  PayInTooLarge,
  unsharedGroupNet,
} from "./settle-ledger";
import { computeSplit, itemizedSplits } from "./splits";
import {
  composeSplit, legacyItemizedBreakdown, normalizeCharges, tipFromPercent,
  type ChargeInput, type CompositionMode,
} from "./composition";
import {
  attachReceipts, chargeRows, parseReceiptRole, recomposeExpense,
  removeAllReceipts, settlementsExistFor, splitRows, VersionConflictError,
} from "./composition-server";
import { storage } from "./storage";
import { currencyDecimals, MAX_MINOR_UNITS, maxMinorFor } from "./currency";
import type { NotificationKind } from "./notification-rules";
import { expensePeople, notify } from "./notifications";
import { expenseCrossesBlock, isBlockedPair } from "./blocks";
import {
  expenseClaimPayload, findIdempotencyReplay, idempotencyClaim, IdempotencyConflictError,
  IdempotencyKeyInvalidError, isUniqueViolation, replayAfterRace, settlementClaimPayload,
  type IdempotencyClaim, type IdempotencyKind,
} from "./idempotency";
import {
  assertValidUpload,
  capString,
  MAX_CATEGORY_LEN,
  MAX_DESCRIPTION_LEN,
  MAX_NOTES_LEN,
  parseCurrency,
  parseDate,
  requireString,
} from "./validate";

// Mobile API v1 ledger endpoints: expenses, items, settlements, receipts.
//
// Guard order mirrors the web server actions in app/actions.ts so the
// app can never do something the web flow forbids (or vice versa):
// identity comes only from the bearer session, client-supplied ids are
// targets validated against the caller's friendships and memberships,
// money is integer cents, and every failure is the one error shape
// { error: { code, message } } with a readable message — never a 500
// for a rule violation.

export class ApiFailure extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

function fail(status: number, code: string, message: string): never {
  throw new ApiFailure(status, code, message);
}

/** Bearer gate + uniform failure mapping for every ledger route. */
export async function withBearer(
  request: Request,
  handler: (me: User) => Promise<Response>,
): Promise<Response> {
  const me = await requireBearerUser(request.headers);
  if (!me) return unauthorized();
  try {
    return await handler(me);
  } catch (e) {
    if (e instanceof ApiFailure) return apiError(e.status, e.code, e.message);
    throw e;
  }
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    fail(400, "invalid_request", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    fail(400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid request body.");
  }
  return parsed.data as T;
}

interface PersonLike {
  id: string;
  name: string;
  email: string;
  isPlaceholder: boolean;
}

const person = (u: PersonLike) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  isPlaceholder: u.isPlaceholder,
});

const idSchema = z.string().min(1).max(128);
const amountCentsSchema = z.number().int().positive().max(MAX_MINOR_UNITS);
const splitModeSchema = z.enum(["equal", "exact", "percentage", "shares"]);
// #360: composition-aware clients send splitMode (including "items")
// and/or charges. Legacy clients keep mode + items + splitByItems.
const compositionModeSchema = z.enum(["items", "equal", "exact", "percentage", "shares"]);
export const chargeSchema = z.object({
  kind: z.enum(["tax", "tip", "fee", "discount", "unaccounted"]),
  label: z.string().max(MAX_DESCRIPTION_LEN).optional(),
  amountCents: z.number().int().min(-MAX_MINOR_UNITS).max(MAX_MINOR_UNITS),
  allocation: z.enum(["inherit", "equal", "items", "shares", "selected"]).optional(),
  selectedUserIds: z.array(idSchema).max(200).optional(),
  source: z.enum(["ocr", "manual", "slip", "inferred", "legacy"]).optional(),
});

// One participant entry. `value` carries the mode-specific number:
// exact cents, an integer percentage, or a share weight. Equal mode
// ignores it. Clean vocabulary throughout so plain text scans of the
// API surface stay true-zero.
const participantSchema = z.object({
  userId: idSchema,
  value: z.number().int().min(0).max(MAX_MINOR_UNITS).optional(),
});

export const itemCreateSchema = z.object({
  description: z.string().min(1).max(MAX_DESCRIPTION_LEN),
  amountCents: z.number().int().min(0).max(MAX_MINOR_UNITS),
  assignedToUserIds: z.array(idSchema).max(200).optional(),
});

/** Same ceiling as the web scan flow. */
const MAX_ITEMS_PER_CREATE = 60;

export const expenseCreateSchema = z.object({
  description: z.string().min(1).max(MAX_DESCRIPTION_LEN),
  amountCents: amountCentsSchema,
  currency: z.string().min(3).max(3).optional(),
  paidById: idSchema.optional(),
  category: z.string().max(MAX_CATEGORY_LEN).optional(),
  date: z.string().max(64).optional(),
  notes: z.string().max(MAX_NOTES_LEN).nullable().optional(),
  mode: splitModeSchema.optional(),
  participants: z.array(participantSchema).min(1).max(200),
  // Receipt lines reviewed before saving. They are stored with the
  // expense in one write; with splitByItems they also decide the shares
  // and `mode` is ignored, whoever paid.
  items: z.array(itemCreateSchema).max(MAX_ITEMS_PER_CREATE).optional(),
  splitByItems: z.boolean().optional(),
  // #360 additive composition fields.
  splitMode: compositionModeSchema.optional(),
  charges: z.array(chargeSchema).max(40).optional(),
  shareWeights: z.record(idSchema, z.number().int().min(0).max(1000)).optional(),
  // #347: optional idempotency key (the Idempotency-Key header is the
  // preferred spelling; this body field is accepted too). Reusing a
  // key with the same payload replays the original create.
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const expensePatchSchema = z.object({
  description: z.string().min(1).max(MAX_DESCRIPTION_LEN).optional(),
  category: z.string().max(MAX_CATEGORY_LEN).optional(),
  date: z.string().max(64).optional(),
  notes: z.string().max(MAX_NOTES_LEN).nullable().optional(),
  amountCents: amountCentsSchema.optional(),
  currency: z.string().min(3).max(3).optional(),
  paidById: idSchema.optional(),
  mode: splitModeSchema.optional(),
  participants: z.array(participantSchema).min(1).max(200).optional(),
  // #360 additive: sending any of these recomposes the expense
  // (including itemized ones) instead of the legacy refusal.
  splitMode: compositionModeSchema.optional(),
  charges: z.array(chargeSchema).max(40).optional(),
  items: z.array(itemCreateSchema).max(MAX_ITEMS_PER_CREATE).optional(),
  shareWeights: z.record(idSchema, z.number().int().min(0).max(1000)).optional(),
  baseVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const addTipSchema = z.object({
  // Exactly one of tipCents / tipPercent (+ optional basis).
  tipCents: z.number().int().positive().max(MAX_MINOR_UNITS).optional(),
  tipPercent: z.number().min(0).max(200).optional(),
  tipBasis: z.enum(["subtotal", "total"]).optional(),
  // Required when a tip already exists: deliberately add more tip,
  // or replace the existing tip with this amount. Without it the
  // request is refused so a retry/client bug cannot double-tip.
  tipAction: z.enum(["additional", "replace"]).optional(),
  baseVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const recomposeSchema = z.object({
  amountCents: amountCentsSchema,
  splitMode: compositionModeSchema,
  participants: z.array(participantSchema).min(1).max(200),
  items: z.array(itemCreateSchema).max(MAX_ITEMS_PER_CREATE).optional(),
  charges: z.array(chargeSchema).max(40).optional(),
  shareWeights: z.record(idSchema, z.number().int().min(0).max(1000)).optional(),
  baseVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const settlementCreateSchema = z.object({
  fromUserId: idSchema,
  toUserId: idSchema,
  amountCents: amountCentsSchema,
  currency: z.string().min(3).max(3).optional(),
  groupId: idSchema.nullable().optional(),
  // "everything" (#125): one payment across every open balance with this
  // person. The server splits it; `groupId` does not apply.
  scope: z.literal("everything").optional(),
  // #126: the currency actually paid in. The server supplies the rate.
  paidCurrency: z.string().min(3).max(3).optional(),
  // #347: see expenseCreateSchema.
  idempotencyKey: z.string().min(1).max(128).optional(),
});

type ExpenseCreateBody = z.infer<typeof expenseCreateSchema>;
type ExpensePatchBody = z.infer<typeof expensePatchSchema>;

/** Per-currency sanity cap (#185): the schema bounds storage, this
 *  bounds value — about USD 1M equivalent in the named currency. */
function assertAmountWithinCap(amountCents: number, currency: string) {
  if (amountCents > maxMinorFor(currency)) {
    fail(400, "amount_too_large", `Amount is too large for ${currency}.`);
  }
}

function cleanText<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    return fail(400, "invalid_request", e instanceof Error ? e.message : "Invalid value.");
  }
}

/** Dedupe participants keeping first occurrence, like the web form. */
function dedupeParticipants(participants: { userId: string; value?: number }[]) {
  const seen = new Set<string>();
  return participants.filter((p) => {
    if (seen.has(p.userId)) return false;
    seen.add(p.userId);
    return true;
  });
}

/** Idempotency claim for an API create (#347). The key may arrive as
 *  the Idempotency-Key header (preferred) or the body's
 *  idempotencyKey field; both present and different is a client bug
 *  and refused, because guessing which one the client will retry
 *  with would re-open the duplicate hole. No key = null = the
 *  previous behavior, so older clients are unaffected. */
function claimFromApi(
  headerKey: string | null | undefined,
  bodyKey: string | undefined,
  payload: unknown,
): IdempotencyClaim | null {
  const header = headerKey?.trim() || null;
  const body = bodyKey?.trim() || null;
  if (header && body && header !== body) {
    fail(400, "invalid_request", "Idempotency-Key header and idempotencyKey field differ — send only one.");
  }
  try {
    return idempotencyClaim(header ?? body, payload);
  } catch (e) {
    if (e instanceof IdempotencyKeyInvalidError) fail(400, "invalid_request", e.message);
    throw e;
  }
}

/** The already-created resource ids for this claim, or null. Same key
 *  with a different payload is a 409 the client can surface. */
async function replayFromApi(
  meId: string,
  kind: IdempotencyKind,
  claim: IdempotencyClaim | null,
): Promise<string[] | null> {
  if (!claim) return null;
  try {
    const record = await findIdempotencyReplay(meId, kind, claim);
    return record ? record.resourceIds : null;
  } catch (e) {
    if (e instanceof IdempotencyConflictError) {
      fail(409, "idempotency_conflict", "This idempotency key was already used with a different payload. Nothing new was recorded.");
    }
    throw e;
  }
}

/** After losing the unique-constraint race to a concurrent duplicate,
 *  resolve to the winner's ids (or the same 409 on payload mismatch). */
async function replayRaceFromApi(
  meId: string,
  kind: IdempotencyKind,
  claim: IdempotencyClaim,
  originalError: unknown,
): Promise<string[]> {
  try {
    const record = await replayAfterRace(meId, kind, claim, originalError);
    return record.resourceIds;
  } catch (e) {
    if (e instanceof IdempotencyConflictError) {
      fail(409, "idempotency_conflict", "This idempotency key was already used with a different payload. Nothing new was recorded.");
    }
    throw e;
  }
}

function computeShares(
  amountCents: number,
  mode: "equal" | "exact" | "percentage" | "shares",
  participants: { userId: string; value?: number }[],
) {
  const payload =
    mode === "exact"
      ? participants.map((p) => ({ userId: p.userId, amountOwedInCents: p.value ?? 0 }))
      : mode === "percentage"
        ? participants.map((p) => ({ userId: p.userId, percentage: p.value ?? 0 }))
        : mode === "shares"
          ? participants.map((p) => ({ userId: p.userId, shares: p.value ?? 1 }))
          : participants.map((p) => p.userId);
  try {
    return computeSplit(amountCents, mode, payload);
  } catch (e) {
    return fail(400, "expense_invalid", e instanceof Error ? e.message : "Invalid split.");
  }
}

function itemShares(
  totalCents: number,
  items: { amountInCents: number; assignedToUserIds: string[] }[],
  participantIds: string[],
) {
  try {
    return itemizedSplits(totalCents, items, participantIds);
  } catch (e) {
    return fail(400, "items_exceed_total", e instanceof Error ? e.message : "Items exceed the expense total.");
  }
}

type ExpenseRow = NonNullable<Awaited<ReturnType<typeof getMyExpense>>>;

export function expenseShape(expense: ExpenseRow) {
  return {
    id: expense.id,
    groupId: expense.groupId,
    group: expense.group ? { id: expense.group.id, name: expense.group.name } : null,
    description: expense.description,
    amountCents: expense.amountInCents,
    currency: expense.currency,
    currencyDecimals: currencyDecimals(expense.currency),
    category: expense.category,
    notes: expense.notes,
    date: expense.date.toISOString(),
    createdAt: expense.createdAt.toISOString(),
    state: expense.voidedAt ? "voided" : "active",
    deleted: expense.voidedAt !== null,
    voidedAt: expense.voidedAt?.toISOString() ?? null,
    voidedById: expense.voidedById,
    paidBy: person(expense.paidBy),
    // #360 additive composition fields. Legacy clients ignore them;
    // amountCents and participants[].amountOwedCents are unchanged.
    splitMode: expense.splitMode ?? (expense.items.length > 0 ? "items" : null),
    splitValues: expense.splitValues ?? null,
    version: expense.version,
    participants: expense.splits.map((s) => ({
      ...person(s.user),
      amountOwedCents: s.amountOwedInCents,
      breakdown: {
        itemsCents: s.itemsInCents,
        taxCents: s.taxInCents,
        tipCents: s.tipInCents,
        feesCents: s.feesInCents,
        discountsCents: s.discountsInCents,
        unaccountedCents: s.unaccountedInCents,
      },
    })),
    charges: (expense.charges ?? []).map((c) => ({
      id: c.id,
      kind: c.kind,
      label: c.label,
      amountCents: c.amountInCents,
      allocation: c.allocation,
      selectedUserIds: c.selectedUserIds,
      source: c.source,
      sortOrder: c.sortOrder,
    })),
    composition: {
      itemsSubtotalCents: expense.items.reduce((a, it) => a + it.amountInCents, 0),
      chargesTotalCents: (expense.charges ?? []).reduce((a, c) => a + c.amountInCents, 0),
      totalCents: expense.amountInCents,
    },
    items: expense.items.map((it) => ({
      id: it.id,
      description: it.description,
      amountCents: it.amountInCents,
      assignedToUserIds:
        it.assignedToUserIds.length > 0
          ? it.assignedToUserIds
          : it.assignedToUserId
            ? [it.assignedToUserId]
            : [],
    })),
    // Receipt metadata only — the stored file location is never exposed;
    // bytes come from GET /api/v1/receipts/:id behind bearer auth.
    receipt: expense.receipt
      ? {
          id: expense.receipt.id,
          fileSizeBytes: Number(expense.receipt.fileSizeBytes),
          uploadedAt: expense.receipt.uploadedAt.toISOString(),
          role: expense.receipt.role,
        }
      : null,
    // #360: every attachment (itemized + signed slip) with its role.
    receipts: (expense.receipts ?? []).map((r) => ({
      id: r.id,
      fileSizeBytes: Number(r.fileSizeBytes),
      uploadedAt: r.uploadedAt.toISOString(),
      role: r.role,
    })),
  };
}

async function expenseDetail(meId: string, expenseId: string) {
  const expense = await getMyExpense(meId, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  return expenseShape(expense as ExpenseRow);
}

/** Detail by id alone, for idempotent replays (#347): the id comes
 *  from the caller's own idempotency record, so it is theirs by
 *  construction — including the case where they recorded an expense
 *  they neither paid for nor share, which expenseDetail cannot see. */
async function expenseDetailById(expenseId: string | undefined) {
  const expense = expenseId
    ? await prisma.expense.findUnique({
        where: { id: expenseId },
        include: {
          receipt: true,
          receipts: { orderBy: { uploadedAt: "asc" } },
          charges: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
          items: { include: { assignedTo: true }, orderBy: { id: "asc" } },
          paidBy: true,
          splits: { include: { user: true } },
          group: { include: { members: { include: { user: true } } } },
        },
      })
    : null;
  if (!expense) {
    fail(409, "idempotency_conflict", "This idempotency key was already used and its expense no longer exists. Nothing new was recorded.");
  }
  return expenseShape(expense as unknown as ExpenseRow);
}

/** Detail visibility: payer/participant, or a current member of the
 *  expense's group (the group ledger shows it to members on web).
 *  Mutations below stay payer/participant-only, exactly like web. */
export async function getExpense(me: User, expenseId: string) {
  const mine = await getMyExpense(me.id, expenseId);
  if (mine) return apiJson({ expense: expenseShape(mine) });
  const expense = await prisma.expense.findFirst({
    where: {
      id: expenseId,
      group: { members: { some: { userId: me.id, status: "MEMBER" } } },
    },
    include: {
      receipt: true,
      receipts: { orderBy: { uploadedAt: "asc" } },
      charges: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
      // Entry order, matching getMyExpense (#337).
      items: { include: { assignedTo: true }, orderBy: { id: "asc" } },
      paidBy: true,
      splits: { include: { user: true } },
      group: { include: { members: { include: { user: true } } } },
    },
  });
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  return apiJson({ expense: expenseShape(expense as ExpenseRow) });
}

async function createExpense(me: User, groupId: string | null, body: ExpenseCreateBody, headerKey?: string | null) {
  const description = cleanText(() => requireString(body.description, MAX_DESCRIPTION_LEN, "description"));
  const category = cleanText(() => capString(body.category || "General", MAX_CATEGORY_LEN, "category")) || "General";
  const currency = cleanText(() => parseCurrency(body.currency ?? me.defaultCurrency));
  assertAmountWithinCap(body.amountCents, currency);
  const notes = body.notes ? cleanText(() => capString(body.notes, MAX_NOTES_LEN, "notes")) : null;
  const date = cleanText(() => parseDate(body.date ?? ""));
  const paidById = body.paidById ?? me.id;
  const participants = dedupeParticipants(body.participants);

  const participantIds = participants.map((p) => p.userId);
  const items = (body.items ?? []).map((item) => {
    assertAmountWithinCap(item.amountCents, currency);
    // Assignments outside the split are dropped, never charged.
    const assignedToUserIds = [...new Set(item.assignedToUserIds ?? [])].filter((id) => participantIds.includes(id));
    return {
      description: cleanText(() => requireString(item.description, MAX_DESCRIPTION_LEN, "item description")),
      amountInCents: item.amountCents,
      assignedToUserIds,
      assignedToUserId: assignedToUserIds.length === 1 ? assignedToUserIds[0] : null,
    };
  });
  if (body.splitByItems && items.length === 0) fail(400, "no_items", "There are no items to split by.");
  // #360: composition-aware create (splitMode and/or charges). Legacy
  // splitByItems without them keeps the equal-remainder math exactly.
  const compositionMode: CompositionMode | null =
    body.splitMode ?? (body.charges && body.charges.length > 0 ? (body.mode ?? "equal") : null);
  const charges = compositionMode
    ? normalizeCharges(
        (body.charges ?? []).map((c) => ({ ...c, amountInCents: c.amountCents })),
        participantIds,
      )
    : [];
  let composed = null as ReturnType<typeof composeSplit> | null;
  if (compositionMode) {
    try {
      composed = composeSplit({
        totalInCents: body.amountCents,
        mode: compositionMode,
        participantIds,
        values: Object.fromEntries(participants.map((x) => [x.userId, x.value ?? (compositionMode === "shares" ? 1 : 0)])),
        shareWeights: body.shareWeights,
        items,
        charges,
      });
    } catch (e) {
      fail(400, "expense_invalid", e instanceof Error ? e.message : "Invalid split.");
    }
    if (composed!.splits.some((x) => x.amountOwedInCents < 0)) {
      fail(400, "expense_invalid", "A discount cannot push anyone below zero.");
    }
  }
  const splits = composed
    ? composed.splits
    : body.splitByItems
      ? itemShares(body.amountCents, items, participantIds)
      : computeShares(body.amountCents, body.mode ?? "equal", participants);
  // #347: replay before scope/block checks — a retry of a create
  // that already landed returns the original even if friendships or
  // memberships moved since. The defaulted date stays out of the
  // payload (body.date as sent), so a retry tomorrow still matches.
  const mode = compositionMode ?? (body.splitByItems ? "items" : (body.mode ?? "equal"));
  const claim = claimFromApi(headerKey, body.idempotencyKey, expenseClaimPayload({
    groupId,
    description,
    amountInCents: body.amountCents,
    currency,
    paidById,
    category,
    date: body.date?.trim() || null,
    notes,
    mode,
    participants: participants.map((participant) => ({
      userId: participant.userId,
      value: mode === "equal" || mode === "items"
        ? null
        : mode === "shares"
          ? (participant.value ?? 1)
          : (participant.value ?? 0),
    })),
    items,
    receiptHash: null,
    charges: compositionMode ? charges : undefined,
  }));
  const replayIds = await replayFromApi(me.id, "expense", claim);
  if (replayIds) {
    return apiJson(
      { expense: await expenseDetailById(replayIds[0]) },
      200,
      { "Idempotency-Replayed": "true" },
    );
  }

  let allowedIds: Set<string>;
  if (groupId) {
    // Only accepted members can be charged; invited members accrue no debt.
    const members = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" } });
    if (!members.some((m) => m.userId === me.id)) {
      fail(404, "group_not_found", "Group not found.");
    }
    allowedIds = new Set(members.map((m) => m.userId));
  } else {
    // Friend expense: me, accepted friends, or a pending request in
    // either direction. Declining later does not erase the expense.
    const friendships = await prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
    });
    allowedIds = new Set([me.id, ...friendships.map((f) => (f.userAId === me.id ? f.userBId : f.userAId))]);
    // #226: pending payer must be in the split (see app/actions.ts).
    const pendingIds = new Set(
      friendships.filter((f) => f.status === "PENDING").map((f) => (f.userAId === me.id ? f.userBId : f.userAId)),
    );
    if (pendingIds.has(paidById) && !participants.some((p) => p.userId === paidById)) {
      fail(400, "payer_pending_not_participant", "The payer has a pending friend request and is not in the split.");
    }
  }
  // #331 defense in depth: no new charge directly across a block.
  if (await expenseCrossesBlock(me.id, paidById, participants.map((p) => p.userId))) {
    fail(400, "expense_invalid", "This expense can't be recorded with the selected people.");
  }
  for (const id of [...participants.map((p) => p.userId), paidById]) {
    if (!allowedIds.has(id)) {
      fail(
        400,
        "participant_out_of_scope",
        groupId
          ? "Every participant and the payer must be a current group member."
          : "Every participant and the payer must be you or one of your friends (a pending request counts).",
      );
    }
  }

  // One transaction: expense + splits + items + activity + the
  // idempotency record. A concurrent duplicate loses on the record's
  // unique constraint and rolls back whole (#347).
  let expense;
  try {
    expense = await prisma.$transaction(async (tx) => {
      const created = await tx.expense.create({
        data: {
          groupId,
          description: description.trim(),
          amountInCents: body.amountCents,
          currency,
          paidById,
          category,
          date,
          notes,
          splitMode: mode,
          splitValues:
            mode === "exact" || mode === "percentage" || mode === "shares"
              ? Object.fromEntries(participants.map((x) => [x.userId, x.value ?? (mode === "shares" ? 1 : 0)]))
              : undefined,
          splits: {
            create: composed
              ? splitRows("", composed).map(({ expenseId: _drop, ...row }) => row)
              : splits,
          },
          items: { create: items },
          charges: composed
            ? { create: chargeRows("", composed).map(({ expenseId: _drop, ...row }) => row) }
            : undefined,
        },
      });
      if (claim) {
        await tx.idempotencyRecord.create({
          data: {
            userId: me.id, kind: "expense", key: claim.key,
            payloadHash: claim.hash, resourceIds: [created.id],
          },
        });
      }
      await tx.activity.create({
        data: {
          groupId,
          userId: me.id,
          type: "expense_added",
          subjectId: paidById,
          message: `Expense "${created.description}" added`,
          data: { description: created.description },
        },
      });
      return created;
    });
  } catch (e) {
    if (claim && isUniqueViolation(e)) {
      const winnerIds = await replayRaceFromApi(me.id, "expense", claim, e);
      return apiJson(
        { expense: await expenseDetailById(winnerIds[0]) },
        200,
        { "Idempotency-Replayed": "true" },
      );
    }
    throw e;
  }
  await notify({ kind: "expense_added", to: expensePeople({ paidById, splits }), actorId: me.id, groupId, subjectId: expense.id });
  return apiJson({ expense: await expenseDetail(me.id, expense.id) }, 201);
}

export const createFriendExpense = (me: User, body: ExpenseCreateBody, headerKey?: string | null) =>
  createExpense(me, null, body, headerKey);
export const createGroupExpense = (me: User, groupId: string, body: ExpenseCreateBody, headerKey?: string | null) =>
  createExpense(me, groupId, body, headerKey);

export async function patchExpense(me: User, expenseId: string, body: ExpensePatchBody) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "A deleted expense cannot be edited — restore it first.");

  const description =
    body.description === undefined
      ? expense.description
      : cleanText(() => requireString(body.description, MAX_DESCRIPTION_LEN, "description"));
  const category =
    body.category === undefined
      ? expense.category
      : cleanText(() => capString(body.category || "General", MAX_CATEGORY_LEN, "category")) || "General";
  const date = body.date === undefined ? expense.date : cleanText(() => parseDate(body.date));
  const notes =
    body.notes === undefined
      ? expense.notes
      : body.notes
        ? cleanText(() => capString(body.notes, MAX_NOTES_LEN, "notes"))
        : null;

  // #360: composition-aware patch recomposes (items/charges/mode/
  // participants/amount) with base-version + idempotency guards.
  // Legacy money patches on itemized expenses keep the refusal below.
  const compositionPatch =
    body.splitMode !== undefined || body.charges !== undefined || body.items !== undefined;
  if (compositionPatch) {
    if (expense.paidById !== me.id) {
      fail(403, "payer_only", "Only the payer can change this expense's amount, items, charges, tip, or split. Participants can view the breakdown.");
    }
    const participantRows = dedupeParticipants(
      body.participants ?? expense.splits.map((x) => ({ userId: x.userId })),
    );
    const participantIds = participantRows.map((x) => x.userId);
    const allowed = new Set<string>([me.id, expense.paidById, ...expense.splits.map((x) => x.userId)]);
    if (expense.groupId) {
      const members = await prisma.groupMember.findMany({ where: { groupId: expense.groupId, status: "MEMBER" } });
      if (!members.some((m) => m.userId === me.id)) fail(403, "not_a_group_member", "You are not a member of this group.");
      for (const m of members) allowed.add(m.userId);
    } else {
      const rows = await prisma.friendship.findMany({
        where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
        select: { userAId: true, userBId: true },
      });
      for (const r of rows) allowed.add(r.userAId === me.id ? r.userBId : r.userAId);
    }
    const paidById = body.paidById ?? expense.paidById;
    if (!allowed.has(paidById)) fail(400, "participant_out_of_scope", "The payer must be part of this expense.");
    for (const id of participantIds) {
      if (!allowed.has(id)) fail(400, "participant_out_of_scope", "Every participant must be part of this expense or eligible to join it.");
    }
    const amountCents = body.amountCents ?? expense.amountInCents;
    const currency = cleanText(() => parseCurrency(body.currency ?? expense.currency));
    assertAmountWithinCap(amountCents, currency);
    const mode: CompositionMode = body.splitMode
      ?? (expense.splitMode as CompositionMode | null)
      ?? (expense.items.length > 0 ? "items" : "equal");
    const items = (body.items ?? expense.items.map((it) => ({
      description: it.description,
      amountCents: it.amountInCents,
      assignedToUserIds: it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
    }))).map((item) => ({
      description: cleanText(() => requireString(item.description, MAX_DESCRIPTION_LEN, "item description")),
      amountInCents: item.amountCents,
      assignedToUserIds: [...new Set(item.assignedToUserIds ?? [])].filter((id) => participantIds.includes(id)),
    }));
    const charges = body.charges
      ? normalizeCharges(body.charges.map((c) => ({ ...c, amountInCents: c.amountCents })), participantIds)
      : expense.charges.map((c) => ({
          kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
          allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
          source: c.source as ChargeInput["source"],
        }));
    const stored = (expense.splitValues ?? null) as Record<string, number> | null;
    const values = Object.fromEntries(participantRows.map((x) => [
      x.userId,
      x.value ?? stored?.[x.userId] ?? (mode === "shares" ? 1 : 0),
    ]));
    const claim = claimFromApi(null, body.idempotencyKey, {
      kind: "expense_edit", expenseId, baseVersion: body.baseVersion ?? null,
      amountCents, currency, paidById, mode, participantIds, values, items, charges,
      description, category, notes,
    });
    const replayIds = await replayFromApi(me.id, "expense", claim);
    if (!replayIds) {
      try {
        await recomposeExpense(expense, {
          totalInCents: amountCents, mode, participantIds, values,
          shareWeights: body.shareWeights, items, charges,
          baseVersion: body.baseVersion ?? null,
          metadata: { description, category, date, notes, currency, paidById },
          activityType: "expense_edited",
          activityMessage: `Expense "${description}" edited`,
          claim, actorId: me.id,
        });
      } catch (e) {
        if (e instanceof VersionConflictError) {
          fail(409, "expense_version_conflict", "This expense changed since you opened it. Reload and try again.");
        }
        if (e instanceof Error && /must|required|negative|zero|sum/.test(e.message)) {
          fail(400, "expense_invalid", e.message);
        }
        throw e;
      }
      await notify({
        kind: "expense_changed",
        to: [...expensePeople(expense), paidById, ...participantIds],
        actorId: me.id, groupId: expense.groupId, subjectId: expenseId,
      });
    }
    return apiJson({ expense: await expenseDetail(me.id, expenseId) });
  }

  const itemCount = await prisma.expenseItem.count({ where: { expenseId } });
  // Whoever was on it before or is on it now hears about the change.
  const involved = expensePeople(expense);
  const touchesMoney =
    body.amountCents !== undefined ||
    body.currency !== undefined ||
    body.paidById !== undefined ||
    body.mode !== undefined ||
    body.participants !== undefined;
  if (touchesMoney && expense.paidById !== me.id) {
    fail(403, "payer_only", "Only the payer can change this expense's amount, items, charges, tip, or split. Participants can view the breakdown.");
  }

  if (itemCount > 0) {
    // Itemized expense: amounts and splits belong to the itemization.
    // Metadata edits are fine; money edits are refused readably rather
    // than silently ignored.
    if (touchesMoney) {
      fail(
        409,
        "expense_itemized",
        "This expense has receipt items, so its amount and splits are managed through itemization. Description, category, date, and notes can still be edited.",
      );
    }
    await prisma.expense.update({ where: { id: expenseId }, data: { description, category, date, notes } });
  } else if (touchesMoney) {
    const amountCents = body.amountCents ?? expense.amountInCents;
    const currency = cleanText(() => parseCurrency(body.currency ?? expense.currency));
    assertAmountWithinCap(amountCents, currency);
    const paidById = body.paidById ?? expense.paidById;
    // People already on the expense stay allowed; new participants must
    // be current group members, or the editor's friends (pending counts).
    const allowed = new Set<string>([me.id, expense.paidById, ...expense.splits.map((s) => s.userId)]);
    if (expense.groupId) {
      const members = await prisma.groupMember.findMany({
        where: { groupId: expense.groupId, status: "MEMBER" },
      });
      if (!members.some((m) => m.userId === me.id)) {
        fail(403, "not_a_group_member", "You are not a member of this group.");
      }
      for (const m of members) allowed.add(m.userId);
    } else {
      const rows = await prisma.friendship.findMany({
        where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
        select: { userAId: true, userBId: true },
      });
      for (const r of rows) allowed.add(r.userAId === me.id ? r.userBId : r.userAId);
    }
    if (!allowed.has(paidById)) {
      fail(400, "participant_out_of_scope", "The payer must be part of this expense.");
    }
    const participants = dedupeParticipants(
      body.participants ?? expense.splits.map((s) => ({ userId: s.userId })),
    );
    for (const p of participants) {
      if (!allowed.has(p.userId)) {
        fail(400, "participant_out_of_scope", "Every participant must be part of this expense or eligible to join it.");
      }
    }
    const splits = computeShares(amountCents, body.mode ?? "equal", participants);
    await prisma.$transaction([
      prisma.expense.update({
        where: { id: expenseId },
        data: {
          description, category, date, notes, amountInCents: amountCents, currency, paidById,
          splitMode: body.mode ?? "equal",
          splitValues: Object.fromEntries(participants.map((x) => [x.userId, x.value ?? 0])),
          version: { increment: 1 },
        },
      }),
      prisma.expenseSplit.deleteMany({ where: { expenseId } }),
      prisma.expenseSplit.createMany({
        data: splits.map((s) => ({
          expenseId, userId: s.userId, amountOwedInCents: s.amountOwedInCents,
          unaccountedInCents: s.amountOwedInCents,
        })),
      }),
    ]);
    involved.push(paidById, ...splits.map((s) => s.userId));
  } else {
    await prisma.expense.update({ where: { id: expenseId }, data: { description, category, date, notes } });
  }

  await prisma.activity.create({
    data: {
      groupId: expense.groupId,
      userId: me.id,
      type: "expense_edited",
      subjectId: expense.paidById,
      message: `Expense "${description}" edited`,
      data: { description },
    },
  });
  await notify({ kind: "expense_changed", to: involved, actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  return apiJson({ expense: await expenseDetail(me.id, expenseId) });
}

/** Delete endpoint (#352): payer or any participant; soft delete
 *  (voidedAt) hidden from normal lists/search, receipt removed,
 *  activity recorded, payer/deleter can restore. */
export async function deleteExpense(me: User, expenseId: string) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_already_voided", "Expense is already deleted.");
  // #360: every attachment goes, quota credited for all.
  await removeAllReceipts(expense);
  await prisma.expense.update({
    where: { id: expenseId },
    data: { voidedAt: new Date(), voidedById: me.id, receiptId: null },
  });
  await prisma.activity.create({
    data: {
      groupId: expense.groupId,
      userId: me.id,
      type: "expense_voided",
      subjectId: expense.paidById,
      message: `Expense "${expense.description}" deleted`,
      data: { description: expense.description, expenseId, participantIds: expensePeople(expense), amountInCents: expense.amountInCents, currency: expense.currency },
    },
  });
  await notify({ kind: "expense_deleted", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  return apiJson({ expense: await expenseDetail(me.id, expenseId) });
}

/** Restore: payer or deleter; receipt file does not come back. */
export async function restoreExpense(me: User, expenseId: string) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (!expense.voidedAt) fail(409, "expense_not_voided", "Expense is not deleted.");
  if (expense.paidById !== me.id && expense.voidedById !== me.id) {
    fail(403, "payer_only", "Only the payer or the person who deleted it can restore a deleted expense.");
  }
  await prisma.expense.update({ where: { id: expenseId }, data: { voidedAt: null, voidedById: null } });
  await prisma.activity.create({
    data: {
      groupId: expense.groupId,
      userId: me.id,
      type: "expense_restored",
      subjectId: expense.paidById,
      message: `Expense "${expense.description}" restored`,
      data: { description: expense.description, expenseId, participantIds: expensePeople(expense), amountInCents: expense.amountInCents, currency: expense.currency },
    },
  });
  await notify({ kind: "expense_restored", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  return apiJson({ expense: await expenseDetail(me.id, expenseId) });
}

export async function addItem(me: User, expenseId: string, body: z.infer<typeof itemCreateSchema>) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) fail(403, "payer_only", "Only the payer can change receipt items.");
  assertAmountWithinCap(body.amountCents, expense.currency);
  const participantIds = new Set([expense.paidById, ...expense.splits.map((s) => s.userId)]);
  // Assignments outside the expense are dropped, never charged.
  const assignedToUserIds = [...new Set((body.assignedToUserIds ?? []).filter((id) => participantIds.has(id)))];
  const item = await prisma.expenseItem.create({
    data: {
      expenseId,
      description: cleanText(() => requireString(body.description, MAX_DESCRIPTION_LEN, "item description")),
      amountInCents: body.amountCents,
      assignedToUserIds,
      assignedToUserId: assignedToUserIds.length === 1 ? assignedToUserIds[0] : null,
    },
  });
  return apiJson(
    {
      item: {
        id: item.id,
        description: item.description,
        amountCents: item.amountInCents,
        assignedToUserIds: item.assignedToUserIds,
      },
      expense: await expenseDetail(me.id, expenseId),
    },
    201,
  );
}

export async function deleteItem(me: User, expenseId: string, itemId: string) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) fail(403, "payer_only", "Only the payer can change receipt items.");
  const { count } = await prisma.expenseItem.deleteMany({ where: { id: itemId, expenseId } });
  return apiJson({ deleted: count > 0, expense: await expenseDetail(me.id, expenseId) });
}

/** Itemization v2: payer only; items drive the splits, the un-itemized
 *  rest (tax, tip, extras) splits equally among all participants. */
export async function applyItemization(me: User, expenseId: string) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) fail(403, "payer_only", "Only the payer can apply itemization.");
  if (expense.items.length === 0) fail(400, "no_items", "There are no items to apply.");
  const participantIds = [
    expense.paidById,
    ...expense.splits.map((s) => s.userId).filter((id) => id !== expense.paidById),
  ];
  const items = expense.items.map((it) => ({
    description: it.description,
    amountInCents: it.amountInCents,
    assignedToUserIds:
      it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
  }));
  // #360: charges present -> proportional recompose; legacy -> the
  // equal remainder materializes as its explicit charge, balances
  // unchanged cent-for-cent.
  if (expense.charges.length > 0) {
    try {
      await recomposeExpense(expense, {
      totalInCents: expense.amountInCents, mode: "items", participantIds, items,
      charges: expense.charges.map((c) => ({
        kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
        allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
        source: c.source as ChargeInput["source"],
      })),
      activityType: "expense_itemized",
      activityMessage: `Itemized split applied to "${expense.description}"`,
        actorId: me.id,
      });
    } catch (error) {
      if (error instanceof Error && /negative|exceeds/.test(error.message)) {
        fail(400, "items_exceed_total", "Items total exceeds the expense total.");
      }
      throw error;
    }
  } else {
    const legacy = legacyItemizedBreakdown(expense.amountInCents, items, participantIds);
    if (legacy.splits.some((share) => share.amountOwedInCents < 0)) {
      fail(400, "items_exceed_total", "Items total exceeds the expense total.");
    }
    await prisma.$transaction(async (tx) => {
      await tx.expense.update({
        where: { id: expenseId },
        data: { splitMode: "items", version: { increment: 1 } },
      });
      await tx.expenseSplit.deleteMany({ where: { expenseId } });
      await tx.expenseSplit.createMany({ data: splitRows(expenseId, legacy) });
      if (legacy.charges.length > 0) {
        await tx.expenseCharge.createMany({ data: chargeRows(expenseId, legacy) });
      }
      await tx.activity.create({
        data: {
          groupId: expense.groupId,
          userId: me.id,
          type: "expense_itemized",
          subjectId: expense.paidById,
          message: `Itemized split applied to "${expense.description}"`,
          data: { description: expense.description },
        },
      });
    });
  }
  await notify({ kind: "expense_changed", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  return apiJson({ expense: await expenseDetail(me.id, expenseId) });
}

// --- Settlements -----------------------------------------------------------

const MAX_PENDING_SETTLEMENTS_PER_PAIR = 10;

type SettlementRow = {
  id: string;
  fromUserId: string;
  toUserId: string;
  amountInCents: number;
  currency: string;
  status: string;
  recordedById: string | null;
  voidRequestedById: string | null;
  groupId: string | null;
  paidCurrency: string | null;
  paidAmountInCents: number | null;
  createdAt: Date;
  fromUser: PersonLike;
  toUser: PersonLike;
};

export function settlementShape(s: SettlementRow) {
  return {
    id: s.id,
    from: person(s.fromUser),
    to: person(s.toUser),
    amountCents: s.amountInCents,
    currency: s.currency,
    currencyDecimals: currencyDecimals(s.currency),
    ...paidShape(s),
    groupId: s.groupId,
    status: s.status,
    // Honest accounting state: a void request still counts until the
    // other party agrees.
    countsTowardBalances: s.status === "CONFIRMED" || s.status === "VOID_REQUESTED",
    recordedById: s.recordedById,
    voidRequestedById: s.voidRequestedById,
    createdAt: s.createdAt.toISOString(),
  };
}

async function settlementDetail(meId: string, settlementId: string) {
  const s = await prisma.settlement.findFirst({
    where: { id: settlementId, OR: [{ fromUserId: meId }, { toUserId: meId }] },
    include: { fromUser: true, toUser: true },
  });
  if (!s) fail(404, "settlement_not_found", "Settlement not found.");
  return settlementShape(s as SettlementRow);
}

export async function getSettlement(me: User, settlementId: string) {
  return apiJson({ settlement: await settlementDetail(me.id, settlementId) });
}

/** #126: the caller's chosen pay-in currency, quoted by the server; null
 *  when paying in the ledger currency. Refused while the setting is off,
 *  rather than quietly recording something other than what was asked. */
async function requestedPayIn(me: User, raw: string | null | undefined, currency: string, legCents: number[]) {
  if (!raw) return null;
  const paidCurrency = cleanText(() => parseCurrency(raw));
  if (paidCurrency === currency) return null;
  if (!me.liveCurrencyConversion) {
    fail(400, "conversion_off", "Turn on paying in another currency in Settings first.");
  }
  try {
    return await payInQuote(currency, paidCurrency, legCents);
  } catch (e) {
    if (e instanceof PayInTooLarge) {
      fail(400, "amount_too_large", `That is too large to record in ${paidCurrency}. Settle in ${currency} instead.`);
    }
    throw e;
  }
}

/** Split one "everything" payment across the open balances, from the
 *  database as it is now. */
async function everythingAllocation(meId: string, otherId: string, currency: string, amountCents: number, youPay: boolean) {
  const { rows } = pairScopes(meId, otherId, await loadPairLedger(meId, otherId), currency);
  return allocateScopes(rows, { amountCents, youPay, originKey: "outside" });
}

export async function createSettlement(me: User, body: z.infer<typeof settlementCreateSchema>, headerKey?: string | null) {
  const { fromUserId, toUserId } = body;
  const everything = body.scope === "everything";
  const groupId = everything ? null : (body.groupId ?? null);
  const currency = cleanText(() => parseCurrency(body.currency ?? me.defaultCurrency));
  assertAmountWithinCap(body.amountCents, currency);
  if (fromUserId === toUserId) fail(400, "settlement_invalid", "You cannot settle with yourself.");
  if (fromUserId !== me.id && toUserId !== me.id) {
    fail(403, "not_a_party", "You are not a party to this settlement.");
  }
  // #347: replay before block/allocation/cap checks — a retry of a
  // create that already landed returns the original legs even if
  // balances (and therefore a fresh allocation) have since moved.
  const paidCurrencyRaw = body.paidCurrency?.trim().toUpperCase() || null;
  const claim = claimFromApi(headerKey, body.idempotencyKey, settlementClaimPayload({
    fromUserId,
    toUserId,
    amountInCents: body.amountCents,
    currency,
    groupId,
    scope: everything ? "everything" : null,
    originScope: everything ? "outside" : null,
    paidCurrency: paidCurrencyRaw && paidCurrencyRaw !== currency ? paidCurrencyRaw : null,
  }));
  const replayIds = await replayFromApi(me.id, "settlement", claim);
  if (replayIds) {
    const settlements = await Promise.all(replayIds.map((id) => settlementDetail(me.id, id)));
    return apiJson(
      { settlement: settlements[0], settlements },
      200,
      { "Idempotency-Replayed": "true" },
    );
  }
  // #331: no new settlement claim directly across a block, group or not.
  if (await isBlockedPair(fromUserId, toUserId)) {
    fail(400, "settlement_invalid", "This settlement can't be recorded with the selected person.");
  }
  const otherId = fromUserId === me.id ? toUserId : fromUserId;
  if (groupId) {
    const members = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" } });
    const ids = new Set(members.map((m) => m.userId));
    if (!ids.has(me.id)) fail(404, "group_not_found", "Group not found.");
    if (!ids.has(fromUserId) || !ids.has(toUserId)) {
      fail(400, "settlement_invalid", "Both parties must be group members.");
    }
  } else if (!(await canSettleWith(me.id, otherId))) {
    fail(400, "settlement_invalid", "You can only settle up with someone you share expenses with.");
  }
  const legs = everything
    ? (await everythingAllocation(me.id, otherId, currency, body.amountCents, fromUserId === me.id)).legs
    : [{ groupId, amountCents: body.amountCents }];
  const pending = await prisma.settlement.count({
    where: {
      recordedById: me.id,
      status: "PENDING",
      OR: [
        { fromUserId, toUserId },
        { fromUserId: toUserId, toUserId: fromUserId },
      ],
    },
  });
  if (pending + legs.length > MAX_PENDING_SETTLEMENTS_PER_PAIR) {
    fail(
      409,
      "too_many_pending_settlements",
      "Too many unconfirmed settlements with this person — ask them to confirm or reject the existing ones first.",
    );
  }
  const paid = await requestedPayIn(me, body.paidCurrency, currency, legs.map((leg) => leg.amountCents));
  // Starts pending: balances move only when the other party confirms.
  // One row per balance it settles, saved together with their
  // activity lines and the idempotency record in one transaction —
  // a concurrent duplicate loses on the record's unique constraint
  // and rolls back whole (#347).
  let savedIds: string[];
  try {
    savedIds = await prisma.$transaction(async (tx) => {
      const createdIds: string[] = [];
      for (const [i, leg] of legs.entries()) {
        const settlement = await tx.settlement.create({
          data: {
            fromUserId,
            toUserId,
            amountInCents: leg.amountCents,
            groupId: leg.groupId,
            currency,
            status: "PENDING",
            recordedById: me.id,
            ...paidColumns(paid, i),
          },
        });
        createdIds.push(settlement.id);
        await tx.activity.create({
          data: {
            groupId: leg.groupId,
            userId: me.id,
            type: "settlement",
            subjectId: toUserId,
            message: "A settlement was recorded (pending confirmation)",
            data: { fromUserId, verb: "recorded" },
          },
        });
      }
      if (claim) {
        await tx.idempotencyRecord.create({
          data: {
            userId: me.id, kind: "settlement", key: claim.key,
            payloadHash: claim.hash, resourceIds: createdIds,
          },
        });
      }
      return createdIds;
    });
  } catch (e) {
    if (claim && isUniqueViolation(e)) {
      const winnerIds = await replayRaceFromApi(me.id, "settlement", claim, e);
      const settlements = await Promise.all(winnerIds.map((id) => settlementDetail(me.id, id)));
      return apiJson(
        { settlement: settlements[0], settlements },
        200,
        { "Idempotency-Replayed": "true" },
      );
    }
    throw e;
  }
  // Several legs still go out as a single notification, winner only.
  await notify(
    ...legs.map((leg, i) => ({
      kind: "payment_recorded" as const,
      to: [otherId],
      actorId: me.id,
      groupId: leg.groupId,
      subjectId: savedIds[i],
    })),
  );
  const settlements = await Promise.all(savedIds.map((id) => settlementDetail(me.id, id)));
  return apiJson({ settlement: settlements[0], settlements }, 201);
}

/**
 * GET /api/v1/settle/:personId — every open balance with one person, the
 * way the website's settle screen splits them. Each row is in the
 * currency it settles in; `everything` nets them all in the viewer's own
 * currency and appears only when there are two or more.
 */
export async function settleOptions(me: User, otherId: string) {
  if (otherId === me.id || !(await canSettleWith(me.id, otherId))) fail(404, "not_found", "Not found.");
  const currency = me.defaultCurrency;
  const [ledger, pending, unsharedCents] = await Promise.all([
    loadPairLedger(me.id, otherId),
    prisma.settlement.findMany({
      where: {
        status: "PENDING",
        OR: [
          { fromUserId: me.id, toUserId: otherId },
          { fromUserId: otherId, toUserId: me.id },
        ],
      },
      include: { fromUser: true, toUser: true },
      orderBy: { createdAt: "desc" },
    }),
    unsharedGroupNet(me.id, otherId, currency),
  ]);
  const overall = pairScopes(me.id, otherId, ledger, currency);
  const baseOf = new Map(ledger.groups.map((g) => [g.id, g.baseCurrency]));
  const inCurrency = new Map([[currency, overall]]);
  for (const code of baseOf.values()) {
    if (!inCurrency.has(code)) inCurrency.set(code, pairScopes(me.id, otherId, ledger, code));
  }
  const scopes = overall.rows
    .map((row) => {
      const own = row.groupId ? (baseOf.get(row.groupId) ?? currency) : currency;
      const netCents = inCurrency.get(own)!.rows.find((r) => r.key === row.key)!.netCents;
      return { groupId: row.groupId, label: row.label, netCents, currency: own };
    })
    .filter((row) => row.netCents !== 0);
  return apiJson({
    scopes,
    everything: scopes.length > 1 ? { netCents: overall.totalCents, currency } : null,
    pending: pending.map((s) => settlementShape(s)),
    unsharedGroups: unsharedCents !== 0 ? { netCents: unsharedCents, currency } : null,
  });
}

export const settlePreviewSchema = z.object({
  amountCents: z.coerce.number().pipe(amountCentsSchema),
  currency: z.string().min(3).max(3),
  youPay: z.enum(["true", "false"]).transform((v) => v === "true"),
  scope: z.literal("everything").optional(),
  paidCurrency: z.string().min(3).max(3).optional(),
});

/**
 * GET /api/v1/settle/:personId/preview — what recording this payment would
 * do, worked out by the same code that records it: the balances an
 * "everything" payment is split over, what stays open after, and the
 * amount in another currency. Nothing is saved.
 */
export async function settlePreview(me: User, otherId: string, url: URL) {
  const parsed = settlePreviewSchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) fail(400, "invalid_request", "Provide amountCents, currency and youPay.");
  const body = parsed.data;
  if (otherId === me.id || !(await canSettleWith(me.id, otherId))) fail(404, "not_found", "Not found.");
  const currency = cleanText(() => parseCurrency(body.currency));
  assertAmountWithinCap(body.amountCents, currency);
  const allocation = body.scope
    ? await everythingAllocation(me.id, otherId, currency, body.amountCents, body.youPay)
    : null;
  const paid = await requestedPayIn(me, body.paidCurrency, currency, [body.amountCents]);
  return apiJson({
    currency,
    legs: allocation?.legs.map(({ groupId, label, amountCents }) => ({ groupId, label, amountCents })) ?? null,
    remaining:
      allocation?.residuals
        .filter((r) => r.remainingCents !== 0)
        .map((r) => ({ label: r.label, netCents: r.remainingCents })) ?? null,
    paid: paid
      ? {
          currency: paid.paidCurrency,
          amountCents: paid.totalPaid,
          rate: formatRateLine(currency, paid.paidCurrency, paid.rateScaled),
          live: paid.live,
          source: paid.rateSource,
          date: paid.rateDate,
        }
      : null,
  });
}

/** What the other party is told. Cancelling an unconfirmed entry is left
 *  out: the notification about it simply never goes out. */
const SETTLEMENT_NEWS: Partial<Record<string, NotificationKind>> = {
  confirmed: "payment_confirmed",
  rejected: "payment_rejected",
  void_requested: "payment_void_requested",
  void_confirmed: "payment_void_agreed",
  void_rejected: "payment_void_declined",
};

export type SettlementAction = "confirm" | "reject" | "void" | "confirm-void" | "reject-void";

export async function settlementAction(me: User, settlementId: string, action: SettlementAction) {
  const s = await prisma.settlement.findFirst({
    where: { id: settlementId, OR: [{ fromUserId: me.id }, { toUserId: me.id }] },
  });
  if (!s) fail(404, "settlement_not_found", "Settlement not found.");

  let data: { status: "PENDING" | "CONFIRMED" | "VOIDED" | "VOID_REQUESTED"; voidRequestedById?: string | null };
  let verb: string;
  // #332: the atomic precondition for this transition. The update below
  // only lands while the row is still in the expected state with the
  // expected actor relationship, so concurrent transitions have exactly
  // one winner; the loser gets a 409 and writes no activity/notification.
  let expected: {
    status: "PENDING" | "CONFIRMED" | "VOID_REQUESTED";
    recordedById?: string | { not: string };
    voidRequestedById?: { not: string };
  };
  let conflict: [string, string];
  if (action === "confirm") {
    if (s.status !== "PENDING") fail(409, "settlement_not_pending", "Settlement is not pending.");
    if (s.recordedById === me.id) {
      fail(409, "settlement_own_entry", "You cannot confirm your own settlement entry.");
    }
    data = { status: "CONFIRMED" };
    verb = "confirmed";
    expected = { status: "PENDING", recordedById: { not: me.id } };
    conflict = ["settlement_not_pending", "Settlement is not pending."];
  } else if (action === "reject") {
    if (s.status !== "PENDING") fail(409, "settlement_not_pending", "Settlement is not pending.");
    if (s.recordedById === me.id) {
      fail(409, "settlement_own_entry", "Cancel your own entry instead of rejecting it.");
    }
    data = { status: "VOIDED" };
    verb = "rejected";
    expected = { status: "PENDING", recordedById: { not: me.id } };
    conflict = ["settlement_not_pending", "Settlement is not pending."];
  } else if (action === "void") {
    if (s.status === "VOIDED") fail(409, "settlement_already_voided", "Settlement is already voided.");
    if (s.status === "VOID_REQUESTED") {
      fail(409, "settlement_void_pending", "A void is already awaiting the other party.");
    }
    if (s.status === "PENDING") {
      if (s.recordedById !== me.id) {
        fail(409, "settlement_not_recorder", "Only the recorder can cancel a pending settlement — reject it instead.");
      }
      data = { status: "VOIDED" };
      verb = "voided";
      expected = { status: "PENDING", recordedById: me.id };
      conflict = ["settlement_not_pending", "Settlement is not pending."];
    } else {
      // Confirmed: voiding needs both parties; this is only the request.
      data = { status: "VOID_REQUESTED", voidRequestedById: me.id };
      verb = "void_requested";
      expected = { status: "CONFIRMED" };
      conflict = ["settlement_already_voided", "Settlement is already voided."];
    }
  } else if (action === "confirm-void") {
    if (s.status !== "VOID_REQUESTED") {
      fail(409, "settlement_no_void_pending", "No void is pending for this settlement.");
    }
    if (s.voidRequestedById === me.id) {
      fail(409, "settlement_own_void_request", "You cannot agree to your own void request.");
    }
    data = { status: "VOIDED", voidRequestedById: null };
    verb = "void_confirmed";
    expected = { status: "VOID_REQUESTED", voidRequestedById: { not: me.id } };
    conflict = ["settlement_no_void_pending", "No void is pending for this settlement."];
  } else {
    // reject-void: either party — declining the request, or withdrawing
    // your own — returns the settlement to confirmed.
    if (s.status !== "VOID_REQUESTED") {
      fail(409, "settlement_no_void_pending", "No void is pending for this settlement.");
    }
    data = { status: "CONFIRMED", voidRequestedById: null };
    verb = "void_rejected";
    expected = { status: "VOID_REQUESTED" };
    conflict = ["settlement_no_void_pending", "No void is pending for this settlement."];
  }

  const claimed = await prisma.settlement.updateMany({ where: { id: s.id, ...expected }, data });
  if (claimed.count !== 1) fail(409, conflict[0], conflict[1]);
  await prisma.activity.create({
    data: {
      groupId: s.groupId,
      userId: me.id,
      type: "settlement",
      subjectId: s.toUserId,
      message: "A settlement was updated",
      data: { fromUserId: s.fromUserId, verb },
    },
  });
  const kind = SETTLEMENT_NEWS[verb];
  // Withdrawing your own void request is not news to the other party.
  if (kind && !(verb === "void_rejected" && s.voidRequestedById === me.id)) {
    await notify({ kind, to: [s.fromUserId, s.toUserId], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  }
  return apiJson({ settlement: await settlementDetail(me.id, s.id) });
}

// --- Receipts --------------------------------------------------------------

/** Multipart upload, payer only, quota-capped, private storage.
 *  On any failure the expense is untouched. Replacing a receipt
 *  removes the old file and credits its bytes back, like web. There
 *  is no receipt-delete on web, so there is none here either. */
export async function uploadReceipt(me: User, expenseId: string, request: Request) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) fail(403, "payer_only", "Only the payer can manage the receipt.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "receipt_missing", "Send the receipt as multipart form data in the \"receipt\" field.");
  }
  const file = form.get("receipt");
  if (!(file instanceof File) || file.size === 0) {
    fail(400, "receipt_missing", "Send the receipt as multipart form data in the \"receipt\" field.");
  }
  const data = Buffer.from(await (file as File).arrayBuffer());
  // #360: optional role (itemized|signed_slip|other). Uploading a
  // signed slip adds it beside the itemized receipt; replacing one
  // role never deletes the other. No role = legacy behavior of
  // replacing the primary photo's role.
  const roleRaw = form.get("role");
  const role = roleRaw === null
    ? parseReceiptRole(expense.receipt?.role ?? "other")
    : parseReceiptRole(roleRaw);
  let created;
  try {
    created = await attachReceipts(
      me, expense,
      [{ fileName: (file as File).name, data, mimeType: (file as File).type, role }],
      { replaceRole: role },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    if (/quota/i.test(message)) fail(413, "receipt_quota_exceeded", "Receipt storage quota exceeded.");
    if (/only the payer/.test(message)) fail(403, "payer_only", "Only the payer can manage the receipt.");
    if (/deleted/.test(message)) fail(409, "expense_voided", "Expense is deleted.");
    // Validation failures from assertValidUpload carry readable text.
    if (/file|image|pdf|type|size|empty/i.test(message)) fail(400, "receipt_invalid", message);
    return fail(502, "receipt_upload_failed", "Receipt upload failed. The expense was not changed.");
  }
  const receipt = created[0] ?? expense.receipts.find((r) => r.role === role) ?? expense.receipt;
  return apiJson(
    {
      receipt: receipt
        ? {
            id: receipt.id,
            fileSizeBytes: Number(receipt.fileSizeBytes),
            uploadedAt: receipt.uploadedAt.toISOString(),
            role: receipt.role,
          }
        : null,
      expense: await expenseDetail(me.id, expenseId),
    },
    201,
  );
}

/** Bearer twin of the web receipt route: payer/participant only, the
 *  stored location is never exposed, bytes stream through here. */
export async function downloadReceipt(me: User, receiptId: string) {
  const receipt = await prisma.receipt
    .findUnique({ where: { id: receiptId }, include: { expense: true, legacyExpense: true } })
    .catch(() => null);
  const ownerExpenseId = receipt?.expense?.id ?? receipt?.legacyExpense?.id ?? null;
  if (!receipt || !ownerExpenseId) fail(404, "receipt_not_found", "Receipt not found.");
  const mine = await getMyExpense(me.id, ownerExpenseId).catch(() => null);
  if (!mine) fail(404, "receipt_not_found", "Receipt not found.");
  const file = await storage.read(receipt.filePath);
  if (!file) fail(404, "receipt_unavailable", "Receipt file is unavailable.");
  return new Response(new Uint8Array(file.body), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// --- #360 add tip / recompose ----------------------------------------------

/** Shared basis derivation for add-tip: remembered split values when
 *  present, owed-amount derivation for legacy expenses. */
function addTipValues(
  expense: ExpenseRow,
  mode: CompositionMode,
  participantIds: string[],
  items: { description: string; amountInCents: number; assignedToUserIds: string[] }[],
  charges: ChargeInput[],
  newTotalInCents: number,
): Record<string, number> {
  const stored = (expense.splitValues ?? null) as Record<string, number> | null;
  if (stored && participantIds.every((id) => Number.isInteger(stored[id]))) {
    const values = Object.fromEntries(participantIds.map((id) => [id, stored[id]]));
    if (mode !== "exact") return values;
    return Object.fromEntries(
      composeSplit({ totalInCents: newTotalInCents, mode: "shares", participantIds, values, items, charges })
        .splits.map((x) => [x.userId, x.amountOwedInCents]),
    );
  }
  if (mode === "shares") {
    const values = Object.fromEntries(expense.splits.map((x) => [x.userId, Math.max(x.amountOwedInCents, 0)]));
    return participantIds.every((id) => values[id] === 0)
      ? Object.fromEntries(participantIds.map((id) => [id, 1]))
      : values;
  }
  if (mode === "percentage") {
    const owed = expense.splits.map((x) => Math.max(x.amountOwedInCents, 0));
    const total = owed.reduce((a, v) => a + v, 0) || 1;
    const pct = owed.map((v) => Math.floor((v * 100) / total));
    let rest = 100 - pct.reduce((a, v) => a + v, 0);
    for (let i = 0; rest > 0 && pct.length > 0; i = (i + 1) % pct.length) { pct[i] += 1; rest -= 1; }
    return Object.fromEntries(participantIds.map((id, i) => [id, pct[i]]));
  }
  if (mode === "exact") {
    const owed = Object.fromEntries(expense.splits.map((x) => [x.userId, Math.max(x.amountOwedInCents, 0)]));
    return Object.fromEntries(
      composeSplit({ totalInCents: newTotalInCents, mode: "shares", participantIds, values: owed, items, charges })
        .splits.map((x) => [x.userId, x.amountOwedInCents]),
    );
  }
  return {};
}

/** POST /expenses/:id/add-tip — tip after save, settlements or not.
 *  Returns the expense plus per-person deltas and whether settlements
 *  already exist in scope, so clients can show the preview warning.
 *  Payer only. If a tip already exists, tipAction must explicitly
 *  say "additional" or "replace". Idempotency key + base version:
 *  a retry cannot double-tip. */
export async function addTip(me: User, expenseId: string, body: z.infer<typeof addTipSchema>, headerKey?: string | null) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) {
    fail(403, "payer_only", "Only the payer can add or replace tip. Participants can view the breakdown.");
  }
  const itemsSubtotal = expense.items.reduce((a, it) => a + it.amountInCents, 0);
  const tipInCents = body.tipCents
    ?? (body.tipPercent !== undefined
      ? tipFromPercent(body.tipBasis === "total" ? expense.amountInCents : (itemsSubtotal || expense.amountInCents), body.tipPercent)
      : 0);
  if (!tipInCents || tipInCents <= 0) {
    fail(400, "invalid_request", "Send tipCents, or tipPercent with an optional tipBasis (subtotal is the default).");
  }
  const existingTipCents = expense.charges
    .filter((c) => c.kind === "tip")
    .reduce((sum, c) => sum + c.amountInCents, 0);
  const tipAction = body.tipAction ?? "additional";
  const deltaInCents = tipAction === "replace" && existingTipCents > 0
    ? tipInCents - existingTipCents
    : tipInCents;
  const newTotalInCents = expense.amountInCents + deltaInCents;
  if (deltaInCents === 0 || newTotalInCents <= 0) {
    fail(400, "invalid_request", "That tip would not change the expense. Send a different tip amount.");
  }
  assertAmountWithinCap(newTotalInCents, expense.currency);
  // Replay before the existing-tip guard: a legitimate retry of the
  // first add-tip now sees the tip it created, and must replay the
  // original result instead of being refused as a double tip.
  const claim = claimFromApi(headerKey, body.idempotencyKey, {
    kind: "expense_add_tip", expenseId, tipInCents, tipAction, baseVersion: body.baseVersion ?? null,
  });
  const replayIds = await replayFromApi(me.id, "expense", claim);
  const settlementsAlreadyExist = await settlementsExistFor(expense);
  if (replayIds) {
    return apiJson(
      {
        expense: await expenseDetail(me.id, expenseId), deltas: [],
        settlementsAlreadyExist, existingTipCents, tipAction, replayed: true,
      },
      200,
      { "Idempotency-Replayed": "true" },
    );
  }
  if (existingTipCents > 0 && body.tipAction === undefined) {
    fail(
      409,
      "tip_already_present",
      `This expense already has a tip of ${existingTipCents} minor units. Send tipAction "additional" to add more tip, or "replace" to replace it. Nothing was changed.`,
    );
  }
  const participantIds = expense.splits.map((x) => x.userId);
  const mode: CompositionMode = (expense.splitMode as CompositionMode | null)
    ?? (expense.items.length > 0 ? "items" : "equal");
  const items = expense.items.map((it) => ({
    description: it.description,
    amountInCents: it.amountInCents,
    assignedToUserIds: it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
  }));
  let charges: ChargeInput[] = expense.charges.map((c) => ({
    kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
    allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
    source: c.source as ChargeInput["source"],
  }));
  if (charges.length === 0 && items.length > 0) {
    const remainder = expense.amountInCents - itemsSubtotal;
    if (remainder !== 0) {
      charges.push({
        kind: "unaccounted", label: "Tax, tip and extras", amountInCents: remainder,
        allocation: "equal", source: "legacy",
      });
    }
  }
  const firstTip = charges.find((c) => c.kind === "tip");
  charges = [
    ...charges.filter((c) => c.kind !== "tip"),
    {
      kind: "tip", label: "Tip",
      amountInCents: tipAction === "replace" ? tipInCents : existingTipCents + tipInCents,
      allocation: firstTip?.allocation ?? "inherit",
      selectedUserIds: firstTip?.selectedUserIds,
      source: "manual",
    },
  ];
  const values = addTipValues(expense, mode, participantIds, items, charges, newTotalInCents);
  let deltas;
  try {
    ({ deltas } = await recomposeExpense(expense, {
      totalInCents: newTotalInCents, mode, participantIds, values, items, charges,
      baseVersion: body.baseVersion ?? null,
      activityType: "expense_tip_added",
      activityMessage: tipAction === "replace" && existingTipCents > 0
        ? `Tip replaced on "${expense.description}"`
        : `Tip added to "${expense.description}"`,
      claim, actorId: me.id,
    }));
  } catch (e) {
    if (e instanceof VersionConflictError) {
      fail(409, "expense_version_conflict", "This expense changed since you opened it. Reload and try again.");
    }
    if (isUniqueViolation(e) && claim) {
      await replayRaceFromApi(me.id, "expense", claim, e);
      return apiJson(
        {
          expense: await expenseDetail(me.id, expenseId), deltas: [],
          settlementsAlreadyExist, existingTipCents, tipAction, replayed: true,
        },
        200,
        { "Idempotency-Replayed": "true" },
      );
    }
    throw e;
  }
  await notify({
    kind: "expense_changed", to: expensePeople(expense),
    actorId: me.id, groupId: expense.groupId, subjectId: expenseId,
  });
  return apiJson({
    expense: await expenseDetail(me.id, expenseId),
    deltas: deltas.map((d) => ({
      userId: d.userId, beforeCents: d.beforeInCents,
      afterCents: d.afterInCents, deltaCents: d.deltaInCents,
    })),
    settlementsAlreadyExist,
    existingTipCents,
    tipAction,
  });
}

/** POST /expenses/:id/recompose — replace items/charges/mode/total
 *  in one guarded, idempotent operation. Payer only; participants
 *  view the breakdown. New participants must already be on the
 *  expense or eligible to join it (same rule as patch). */
export async function recompose(me: User, expenseId: string, body: z.infer<typeof recomposeSchema>, headerKey?: string | null) {
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) fail(404, "expense_not_found", "Expense not found.");
  if (expense.voidedAt) fail(409, "expense_voided", "Expense is deleted.");
  if (expense.paidById !== me.id) {
    fail(403, "payer_only", "Only the payer can change this expense's amount, items, charges, tip, or split. Participants can view the breakdown.");
  }
  assertAmountWithinCap(body.amountCents, expense.currency);
  const participantRows = dedupeParticipants(body.participants);
  const participantIds = participantRows.map((x) => x.userId);
  const allowed = new Set<string>([me.id, expense.paidById, ...expense.splits.map((x) => x.userId)]);
  if (expense.groupId) {
    const members = await prisma.groupMember.findMany({ where: { groupId: expense.groupId, status: "MEMBER" } });
    if (!members.some((m) => m.userId === me.id)) fail(403, "not_a_group_member", "You are not a member of this group.");
    for (const m of members) allowed.add(m.userId);
  } else {
    const rows = await prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
      select: { userAId: true, userBId: true },
    });
    for (const r of rows) allowed.add(r.userAId === me.id ? r.userBId : r.userAId);
  }
  for (const id of participantIds) {
    if (!allowed.has(id)) fail(400, "participant_out_of_scope", "Every participant must be part of this expense or eligible to join it.");
  }
  const items = (body.items ?? []).map((item) => ({
    description: cleanText(() => requireString(item.description, MAX_DESCRIPTION_LEN, "item description")),
    amountInCents: item.amountCents,
    assignedToUserIds: [...new Set(item.assignedToUserIds ?? [])].filter((id) => participantIds.includes(id)),
  }));
  const charges = normalizeCharges(
    (body.charges ?? []).map((c) => ({ ...c, amountInCents: c.amountCents })),
    participantIds,
  );
  const values = Object.fromEntries(participantRows.map((x) => [
    x.userId, x.value ?? (body.splitMode === "shares" ? 1 : 0),
  ]));
  const claim = claimFromApi(headerKey, body.idempotencyKey, {
    kind: "expense_recompose", expenseId, baseVersion: body.baseVersion ?? null,
    amountCents: body.amountCents, splitMode: body.splitMode, participantIds, values, items, charges,
  });
  const replayIds = await replayFromApi(me.id, "expense", claim);
  if (replayIds) {
    return apiJson(
      { expense: await expenseDetail(me.id, expenseId), deltas: [], replayed: true },
      200,
      { "Idempotency-Replayed": "true" },
    );
  }
  let deltas;
  try {
    ({ deltas } = await recomposeExpense(expense, {
      totalInCents: body.amountCents, mode: body.splitMode, participantIds, values,
      shareWeights: body.shareWeights, items, charges,
      baseVersion: body.baseVersion ?? null,
      activityType: "expense_edited",
      activityMessage: `Expense "${expense.description}" edited`,
      claim, actorId: me.id,
    }));
  } catch (e) {
    if (e instanceof VersionConflictError) {
      fail(409, "expense_version_conflict", "This expense changed since you opened it. Reload and try again.");
    }
    if (e instanceof Error && /must|required|negative|zero|sum/.test(e.message)) {
      fail(400, "expense_invalid", e.message);
    }
    throw e;
  }
  await notify({
    kind: "expense_changed",
    to: [...expensePeople(expense), ...participantIds],
    actorId: me.id, groupId: expense.groupId, subjectId: expenseId,
  });
  return apiJson({
    expense: await expenseDetail(me.id, expenseId),
    deltas: deltas.map((d) => ({
      userId: d.userId, beforeCents: d.beforeInCents,
      afterCents: d.afterInCents, deltaCents: d.deltaInCents,
    })),
  });
}
