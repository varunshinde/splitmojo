import { createHash } from "crypto";
import { prisma } from "./db";

// Idempotent creates (#347). On slow connectivity the Save button used
// to stay live while the request was in flight, so repeated clicks —
// or a retry after a lost response — recorded the same expense or
// settlement several times. The fix is end to end:
//
//  - each form instance (or API request) carries one idempotency key,
//    generated once and reused by every retry of that same submit;
//  - the server stores the key, scoped to the creator and the kind of
//    create, in the SAME transaction as the row it created, under a
//    unique constraint — concurrent duplicates race on that constraint
//    and exactly one wins, the loser replays the winner's row;
//  - a retry with the same key and the same payload returns the
//    original row as a success; the same key with a DIFFERENT payload
//    is a readable conflict, never a silent second create;
//  - a key is only recorded on a successful create, so fixing a
//    validation error and resubmitting the same form instance can
//    never false-conflict;
//  - no key (older API clients, no-JS form posts) keeps the previous
//    behavior exactly, and legitimately identical expenses under
//    different keys are always allowed.

export type IdempotencyKind = "expense" | "settlement";

/** Same key, different payload. Callers map this to a flash error
 *  (web) or 409 `idempotency_conflict` (API). */
export class IdempotencyConflictError extends Error {
  constructor() {
    super("this submit was already recorded with different details");
    this.name = "IdempotencyConflictError";
  }
}

/** A key was supplied but is not a usable one (too short/long or
 *  characters outside the accepted set). */
export class IdempotencyKeyInvalidError extends Error {
  constructor() {
    super("idempotency key must be 8-128 characters of letters, digits, '.', '_', ':' or '-'");
    this.name = "IdempotencyKeyInvalidError";
  }
}

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** Normalize a client-supplied key: absent/blank -> null (no
 *  idempotency, previous behavior); present but malformed -> throw,
 *  because silently ignoring a key the client believes in would
 *  re-open the duplicate hole it was trying to close. */
export function parseIdempotencyKey(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const key = String(raw).trim();
  if (!key) return null;
  if (!KEY_PATTERN.test(key)) throw new IdempotencyKeyInvalidError();
  return key;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** Canonical hash of a normalized create payload. Callers normalize
 *  first (trimmed text, parsed currency, participants/items sorted)
 *  and exclude anything the server derives or that moves on its own
 *  (defaulted dates, quoted rates, scope allocations), so a genuine
 *  retry always hashes identically. */
export function payloadHash(payload: unknown): string {
  return createHash("sha256").update(stableStringify(payload)).digest("hex");
}

export interface IdempotencyClaim {
  key: string;
  hash: string;
}

/** Build a claim from a raw key + normalized payload, or null when no
 *  key was supplied. */
export function idempotencyClaim(rawKey: unknown, payload: unknown): IdempotencyClaim | null {
  const key = parseIdempotencyKey(rawKey);
  return key ? { key, hash: payloadHash(payload) } : null;
}

export interface IdempotencyRecordRow {
  resourceIds: string[];
  payloadHash: string;
}

/** The stored record for this creator+kind+key, if a previous submit
 *  already succeeded. Throws IdempotencyConflictError when the key
 *  was used with a different payload. */
export async function findIdempotencyReplay(
  userId: string,
  kind: IdempotencyKind,
  claim: IdempotencyClaim,
): Promise<IdempotencyRecordRow | null> {
  const record = await prisma.idempotencyRecord.findUnique({
    where: { userId_kind_key: { userId, kind, key: claim.key } },
    select: { resourceIds: true, payloadHash: true },
  });
  if (!record) return null;
  if (record.payloadHash !== claim.hash) throw new IdempotencyConflictError();
  return record;
}

/** True for a Prisma unique-constraint violation (the losing side of
 *  a concurrent duplicate submit). */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

/** After losing the unique-constraint race, load the winner's record.
 *  The constraint only fires once the winner's transaction commits,
 *  so the record is visible. A hash mismatch is a conflict; a missing
 *  record means the violation came from something else, so the
 *  original error is rethrown. */
export async function replayAfterRace(
  userId: string,
  kind: IdempotencyKind,
  claim: IdempotencyClaim,
  originalError: unknown,
): Promise<IdempotencyRecordRow> {
  const record = await findIdempotencyReplay(userId, kind, claim);
  if (!record) throw originalError;
  return record;
}

/** Canonical expense payload for the idempotency hash — shared by the web forms
 *  and the API, so a key means the same thing on either surface. Participants and items are sorted;
 *  server-derived values (defaulted date) stay out. */
export function expenseClaimPayload(input: {
  groupId: string | null;
  description: string;
  amountInCents: number;
  currency: string;
  paidById: string;
  category: string;
  date: string | null;
  notes: string | null;
  mode: string;
  participants: { userId: string; value: number | null }[];
  items: { description: string; amountInCents: number; assignedToUserIds: string[] }[];
  receiptHash: string | null;
  // #360 composition identity: charge lines and every receipt photo
  // (hash + role) are part of the payload, so the same key with a
  // different tip or a different signed slip is a conflict, and a
  // retry never re-uploads or double-tips. Omitted entirely when
  // absent so pre-#360 payload hashes are unchanged.
  charges?: {
    kind: string; label: string; amountInCents: number;
    allocation: string; selectedUserIds: string[]; source: string;
  }[];
  receipts?: { hash: string; role: string }[];
}) {
  return {
    kind: "expense",
    groupId: input.groupId,
    description: input.description.trim(),
    amountCents: input.amountInCents,
    currency: input.currency,
    paidById: input.paidById,
    category: input.category || "General",
    date: input.date,
    notes: input.notes,
    mode: input.mode,
    participants: [...input.participants].sort((a, b) => (a.userId < b.userId ? -1 : 1)),
    items: input.items
      .map((item) => ({
        description: item.description,
        amountCents: item.amountInCents,
        assignedToUserIds: [...item.assignedToUserIds].sort(),
      }))
      .sort((a, b) => (a.description < b.description ? -1 : a.description > b.description ? 1 : a.amountCents - b.amountCents)),
    receiptHash: input.receiptHash,
    ...(input.charges && input.charges.length > 0
      ? {
          charges: input.charges.map((c) => ({
            kind: c.kind, label: c.label, amountCents: c.amountInCents,
            allocation: c.allocation, selectedUserIds: [...c.selectedUserIds].sort(), source: c.source,
          })),
        }
      : {}),
    ...(input.receipts && input.receipts.length > 0
      ? { receipts: [...input.receipts].sort((a, b) => (a.role < b.role ? -1 : a.role > b.role ? 1 : a.hash < b.hash ? -1 : 1)) }
      : {}),
  };
}

/** Canonical settlement payload for the idempotency hash — shared by the web forms and the API. The requested pay-in currency is in; the quoted
 *  rate and the scope allocation (both server-derived, both able to
 *  move between retries) stay out. */
export function settlementClaimPayload(input: {
  fromUserId: string;
  toUserId: string;
  amountInCents: number;
  currency: string;
  groupId: string | null;
  scope: string | null;
  originScope: string | null;
  paidCurrency: string | null;
}) {
  return { kind: "settlement", ...input };
}

