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
    participants: expense.splits.map((s) => ({
      ...person(s.user),
      amountOwedCents: s.amountOwedInCents,
    })),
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
        }
      : null,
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
  const splits = body.splitByItems
    ? itemShares(body.amountCents, items, participantIds)
    : computeShares(body.amountCents, body.mode ?? "equal", participants);
  // #347: replay before scope/block checks — a retry of a create
  // that already landed returns the original even if friendships or
  // memberships moved since. The defaulted date stays out of the
  // payload (body.date as sent), so a retry tomorrow still matches.
  const mode = body.splitByItems ? "items" : (body.mode ?? "equal");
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
          splits: { create: splits },
          items: { create: items },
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

  const itemCount = await prisma.expenseItem.count({ where: { expenseId } });
  // Whoever was on it before or is on it now hears about the change.
  const involved = expensePeople(expense);
  const touchesMoney =
    body.amountCents !== undefined ||
    body.currency !== undefined ||
    body.paidById !== undefined ||
    body.mode !== undefined ||
    body.participants !== undefined;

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
        data: { description, category, date, notes, amountInCents: amountCents, currency, paidById },
      }),
      prisma.expenseSplit.deleteMany({ where: { expenseId } }),
      prisma.expenseSplit.createMany({
        data: splits.map((s) => ({ expenseId, userId: s.userId, amountOwedInCents: s.amountOwedInCents })),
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
  if (expense.receipt) {
    await storage.remove(expense.receipt.filePath).catch(() => {});
    await prisma.receipt.delete({ where: { id: expense.receipt.id } }).catch(() => {});
    await prisma.user
      .update({
        where: { id: expense.paidById },
        data: { receiptStorageUsedBytes: { decrement: expense.receipt.fileSizeBytes } },
      })
      .catch(() => {});
    await prisma.user
      .updateMany({
        where: { id: expense.paidById, receiptStorageUsedBytes: { lt: 0 } },
        data: { receiptStorageUsedBytes: BigInt(0) },
      })
      .catch(() => {});
  }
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
    amountInCents: it.amountInCents,
    assignedToUserIds:
      it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
  }));
  const shares = itemShares(expense.amountInCents, items, participantIds);
  await prisma.$transaction([
    prisma.expenseSplit.deleteMany({ where: { expenseId } }),
    prisma.expenseSplit.createMany({
      data: shares.map((s) => ({ expenseId, userId: s.userId, amountOwedInCents: s.amountOwedInCents })),
    }),
  ]);
  await prisma.activity.create({
    data: {
      groupId: expense.groupId,
      userId: me.id,
      type: "expense_itemized",
      subjectId: expense.paidById,
      message: `Itemized split applied to "${expense.description}"`,
      data: { description: expense.description },
    },
  });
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
  try {
    assertValidUpload((file as File).name, data, (file as File).type);
  } catch (e) {
    fail(400, "receipt_invalid", e instanceof Error ? e.message : "Invalid receipt file.");
  }
  try {
    assertCanUpload(me.receiptStorageUsedBytes, BigInt(data.byteLength), me.receiptStorageQuotaBytes);
  } catch {
    fail(413, "receipt_quota_exceeded", "Receipt storage quota exceeded.");
  }

  let saved: { filePath: string; fileSizeBytes: bigint };
  try {
    saved = await storage.save((file as File).name, data);
  } catch {
    return fail(502, "receipt_upload_failed", "Receipt upload failed. The expense was not changed.");
  }
  let receipt;
  try {
    receipt = await prisma.receipt.create({
      data: { filePath: saved.filePath, fileSizeBytes: saved.fileSizeBytes },
    });
    await prisma.expense.update({ where: { id: expenseId }, data: { receiptId: receipt.id } });
  } catch {
    await storage.remove(saved.filePath).catch(() => {});
    return fail(502, "receipt_upload_failed", "Receipt upload failed. The expense was not changed.");
  }
  await prisma.user.update({
    where: { id: me.id },
    data: { receiptStorageUsedBytes: { increment: saved.fileSizeBytes } },
  });
  const old = expense.receipt;
  if (old) {
    await storage.remove(old.filePath).catch(() => {});
    await prisma.receipt.delete({ where: { id: old.id } }).catch(() => {});
    await prisma.user
      .update({
        where: { id: me.id },
        data: { receiptStorageUsedBytes: { decrement: old.fileSizeBytes } },
      })
      .catch(() => {});
    await prisma.user
      .updateMany({
        where: { id: me.id, receiptStorageUsedBytes: { lt: 0 } },
        data: { receiptStorageUsedBytes: BigInt(0) },
      })
      .catch(() => {});
  }
  return apiJson(
    {
      receipt: {
        id: receipt.id,
        fileSizeBytes: Number(receipt.fileSizeBytes),
        uploadedAt: receipt.uploadedAt.toISOString(),
      },
      expense: await expenseDetail(me.id, expenseId),
    },
    201,
  );
}

/** Bearer twin of the web receipt route: payer/participant only, the
 *  stored location is never exposed, bytes stream through here. */
export async function downloadReceipt(me: User, receiptId: string) {
  const receipt = await prisma.receipt
    .findUnique({ where: { id: receiptId }, include: { expense: true } })
    .catch(() => null);
  if (!receipt || !receipt.expense) fail(404, "receipt_not_found", "Receipt not found.");
  const mine = await getMyExpense(me.id, receipt.expense.id).catch(() => null);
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
