// Bill composition math (#360) — pure, integer minor units only.
//
// A receipt is a composition, not "items plus one magic total":
//   items subtotal + tax + fees - discounts + tip + unaccounted
//     = final total (canonical, user-confirmed)
// Charges are first-class lines, never fake items. By default every
// charge follows the chosen split basis: Items mode allocates
// proportionally to each person's assigned item subtotal, Shares by
// share weights, Equal equally, Percent by the entered percentages,
// Exact in proportion to the entered exact amounts (which stay
// authoritative for the final owed amounts). A charge may override
// its allocation (equal / by items / by shares / only selected).
//
// Rounding: each charge is allocated by largest remainder with
// deterministic participant order, signed amounts included, so every
// per-person breakdown column sums exactly to its charge and every
// breakdown row sums exactly to that person's owed amount.

export type CompositionMode = "items" | "equal" | "exact" | "percentage" | "shares";
export type ChargeKind = "tax" | "tip" | "fee" | "discount" | "unaccounted";
export type ChargeAllocation = "inherit" | "equal" | "items" | "shares" | "selected";
export type ChargeSource = "ocr" | "manual" | "slip" | "inferred" | "legacy";

export interface ChargeInput {
  kind: ChargeKind;
  label?: string;
  /** Signed minor units: discounts are negative, everything else
   *  positive except unaccounted, which may be either sign. */
  amountInCents: number;
  allocation?: ChargeAllocation;
  selectedUserIds?: string[];
  source?: ChargeSource;
  sortOrder?: number;
}

export interface CompositionItem {
  description?: string;
  amountInCents: number;
  assignedToUserIds: string[];
}

export interface Breakdown {
  itemsInCents: number;
  taxInCents: number;
  tipInCents: number;
  feesInCents: number;
  /** Signed (negative or zero). */
  discountsInCents: number;
  unaccountedInCents: number;
}

export interface ComposedShare {
  userId: string;
  amountOwedInCents: number;
  breakdown: Breakdown;
}

export interface CompositionResult {
  splits: ComposedShare[];
  itemsSubtotalInCents: number;
  chargesTotalInCents: number;
  /** final total - (items + charges); allocated like a charge. */
  unaccountedInCents: number;
  compositionTotalInCents: number;
  /** The charge rows to persist: the caller's charges plus an
   *  unaccounted row when the gap is nonzero. */
  charges: Required<Omit<ChargeInput, "label"> & { label: string }>[];
  warnings: string[];
}

const CHARGE_KINDS: ChargeKind[] = ["tax", "tip", "fee", "discount", "unaccounted"];
const ALLOCATIONS: ChargeAllocation[] = ["inherit", "equal", "items", "shares", "selected"];
const SOURCES: ChargeSource[] = ["ocr", "manual", "slip", "inferred", "legacy"];

export const DEFAULT_CHARGE_LABEL: Record<ChargeKind, string> = {
  tax: "Tax",
  tip: "Tip",
  fee: "Fee",
  discount: "Discount",
  unaccounted: "Unaccounted difference",
};

/** Normalize one untrusted charge (form JSON / API body). Returns null
 *  for anything malformed or zero. Discounts are stored negative and
 *  tax/tip/fee positive regardless of the sign the client sent;
 *  unaccounted keeps its sign. Selected ids are filtered to the
 *  participants so a crafted payload cannot charge outsiders. */
export function normalizeCharge(
  raw: unknown,
  participantIds: string[],
  index = 0,
): CompositionResult["charges"][number] | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kind = CHARGE_KINDS.includes(o.kind as ChargeKind) ? (o.kind as ChargeKind) : null;
  if (!kind) return null;
  const amountRaw = Number(o.amountInCents ?? o.amountCents);
  if (!Number.isInteger(amountRaw) || amountRaw === 0) return null;
  const amountInCents =
    kind === "discount" ? -Math.abs(amountRaw)
    : kind === "unaccounted" ? amountRaw
    : Math.abs(amountRaw);
  const allocation = ALLOCATIONS.includes(o.allocation as ChargeAllocation)
    ? (o.allocation as ChargeAllocation)
    : "inherit";
  const allowed = new Set(participantIds);
  const selectedUserIds = Array.isArray(o.selectedUserIds)
    ? [...new Set(o.selectedUserIds.map(String).filter((id) => allowed.has(id)))]
    : [];
  if (allocation === "selected" && selectedUserIds.length === 0) return null;
  const label = String(o.label ?? "").trim().slice(0, 100) || DEFAULT_CHARGE_LABEL[kind];
  const source = SOURCES.includes(o.source as ChargeSource) ? (o.source as ChargeSource) : "manual";
  const sortOrder = Number.isInteger(Number(o.sortOrder)) ? Number(o.sortOrder) : index;
  return { kind, label, amountInCents, allocation, selectedUserIds, source, sortOrder };
}

export function normalizeCharges(raw: unknown, participantIds: string[]): CompositionResult["charges"] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 40)
    .map((c, i) => normalizeCharge(c, participantIds, i))
    .filter((c): c is CompositionResult["charges"][number] => c !== null);
}

/** Signed largest-remainder allocation. Weights are non-negative
 *  integers; a zero weight gets exactly zero. When every weight is
 *  zero the amount falls back to equal weights (callers surface a
 *  warning). Remainder cents go to the largest fractional parts,
 *  ties broken by participant order, so results are deterministic. */
export function allocateSigned(amountInCents: number, weights: number[]): number[] {
  if (!Number.isInteger(amountInCents)) throw new Error("amount must be integer minor units");
  if (weights.length === 0) throw new Error("at least one participant is required");
  for (const w of weights) {
    if (!Number.isInteger(w) || w < 0) throw new Error("weights must be non-negative integers");
  }
  const sign = amountInCents < 0 ? -1 : 1;
  const total = Math.abs(amountInCents);
  let effective = weights;
  let weightSum = weights.reduce((a, w) => a + w, 0);
  if (weightSum === 0) {
    effective = weights.map(() => 1);
    weightSum = weights.length;
  }
  const exact = effective.map((w) => (total * w) / weightSum);
  const result = exact.map((v) => Math.floor(v));
  let remainder = total - result.reduce((a, v) => a + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    result[i] += 1;
    remainder -= 1;
  }
  return result.map((v) => sign * v);
}

/** Each person's assigned item subtotal: an item shared by a subset
 *  contributes an equal slice to each assignee's basis (empty
 *  assignees = everyone). This is the Items-mode basis, so a person
 *  with no items has a zero basis and owes no tax or tip. */
export function itemBasis(
  items: CompositionItem[],
  participantIds: string[],
): { basis: number[]; itemShares: number[] } {
  const basis = participantIds.map(() => 0);
  const itemShares = participantIds.map(() => 0);
  const indexOf = new Map(participantIds.map((id, i) => [id, i]));
  for (const item of items) {
    if (!Number.isInteger(item.amountInCents) || item.amountInCents < 0) {
      throw new Error("item amount must be a non-negative integer (minor units)");
    }
    const targets = [...new Set(item.assignedToUserIds.filter((id) => indexOf.has(id)))];
    const splitAmong = targets.length > 0 ? targets : participantIds;
    const weights = participantIds.map((id) => (splitAmong.includes(id) ? 1 : 0));
    const shares = allocateSigned(item.amountInCents, weights);
    shares.forEach((share, i) => {
      basis[i] += share;
      itemShares[i] += share;
    });
  }
  return { basis, itemShares };
}

export interface ComposeInput {
  totalInCents: number;
  mode: CompositionMode;
  participantIds: string[];
  /** Mode inputs by user id: exact minor units, integer percentages,
   *  or share weights (0 allowed in composition mode when explicit). */
  values?: Record<string, number>;
  /** Share weights for a per-charge "by shares" override when the
   *  active mode is not Shares. Falls back to `values`. */
  shareWeights?: Record<string, number>;
  items?: CompositionItem[];
  charges?: ChargeInput[];
}

/** The sentence shown under the charge lines, per mode. */
export function allocationSentence(mode: CompositionMode): string {
  switch (mode) {
    case "items": return "Tax and tip follow what each person ordered.";
    case "shares": return "Tax and tip follow share weights — 2 shares pays twice the tax of 1 share.";
    case "equal": return "Tax and tip split equally.";
    case "percentage": return "Tax and tip follow your percentages.";
    case "exact": return "Exact amounts are final. Tax and tip are shown in the same proportion.";
  }
}

function basisWeights(input: ComposeInput, itemsBasis: number[]): number[] {
  const { mode, participantIds, values = {} } = input;
  switch (mode) {
    case "items":
      return itemsBasis;
    case "equal":
      return participantIds.map(() => 1);
    case "percentage": {
      const weights = participantIds.map((id) => values[id] ?? 0);
      for (const w of weights) {
        if (!Number.isInteger(w) || w < 0 || w > 100) throw new Error("each percentage must be an integer between 0 and 100");
      }
      if (weights.reduce((a, w) => a + w, 0) !== 100) throw new Error("percentages must sum to 100");
      return weights;
    }
    case "shares": {
      const weights = participantIds.map((id) => values[id] ?? 1);
      for (const w of weights) {
        if (!Number.isInteger(w) || w < 0 || w > 1000) throw new Error("each share weight must be an integer between 0 and 1000");
      }
      if (weights.every((w) => w === 0)) throw new Error("at least one share weight must be more than zero");
      return weights;
    }
    case "exact": {
      const weights = participantIds.map((id) => values[id] ?? 0);
      for (const w of weights) {
        if (!Number.isInteger(w) || w < 0) throw new Error("exact amounts cannot be negative");
      }
      if (weights.reduce((a, w) => a + w, 0) !== input.totalInCents) {
        throw new Error("exact amounts must sum to the final total");
      }
      return weights;
    }
  }
}

function chargeWeights(
  charge: CompositionResult["charges"][number],
  input: ComposeInput,
  basis: number[],
  itemsBasis: number[],
): number[] {
  const { participantIds } = input;
  switch (charge.allocation) {
    case "equal":
      return participantIds.map(() => 1);
    case "items":
      return itemsBasis;
    case "shares": {
      const source = input.mode === "shares" ? (input.values ?? {}) : (input.shareWeights ?? input.values ?? {});
      return participantIds.map((id) => {
        const w = source[id] ?? 1;
        if (!Number.isInteger(w) || w < 0 || w > 1000) throw new Error("each share weight must be an integer between 0 and 1000");
        return w;
      });
    }
    case "selected":
      return participantIds.map((id) => (charge.selectedUserIds.includes(id) ? 1 : 0));
    case "inherit":
    default:
      return basis;
  }
}

const emptyBreakdown = (): Breakdown => ({
  itemsInCents: 0, taxInCents: 0, tipInCents: 0,
  feesInCents: 0, discountsInCents: 0, unaccountedInCents: 0,
});

function addToBreakdown(b: Breakdown, kind: ChargeKind, amount: number) {
  if (kind === "tax") b.taxInCents += amount;
  else if (kind === "tip") b.tipInCents += amount;
  else if (kind === "fee") b.feesInCents += amount;
  else if (kind === "discount") b.discountsInCents += amount;
  else b.unaccountedInCents += amount;
}

export function breakdownSum(b: Breakdown): number {
  return b.itemsInCents + b.taxInCents + b.tipInCents + b.feesInCents + b.discountsInCents + b.unaccountedInCents;
}

/**
 * Compose splits from items + charges + final total.
 *
 * The final total is canonical. Any gap between the composition and
 * the total becomes an explicit unaccounted charge allocated by the
 * split basis — a warning, never a dead end. Only impossible states
 * throw: no participants, non-positive total, percentages not
 * summing to 100, exact amounts not summing to the total, Items mode
 * with no items.
 */
export function composeSplit(input: ComposeInput): CompositionResult {
  const { totalInCents, mode, participantIds } = input;
  if (!Number.isInteger(totalInCents) || totalInCents <= 0) {
    throw new Error("final total must be a positive integer (minor units)");
  }
  if (participantIds.length === 0) throw new Error("at least one participant is required");
  if (new Set(participantIds).size !== participantIds.length) throw new Error("participants must be unique");
  const items = input.items ?? [];
  if (mode === "items" && items.length === 0) {
    throw new Error("add at least one item, or choose another split mode");
  }
  const warnings: string[] = [];
  const { basis: itemsBasis, itemShares } = itemBasis(items, participantIds);
  const itemsSubtotalInCents = items.reduce((a, it) => a + it.amountInCents, 0);
  const basis = basisWeights(input, itemsBasis);
  if (basis.every((w) => w === 0)) warnings.push("zero_basis_equal_fallback");

  const charges = normalizeCharges(input.charges ?? [], participantIds);
  const chargesTotalInCents = charges.reduce((a, c) => a + c.amountInCents, 0);
  const compositionTotalInCents = itemsSubtotalInCents + chargesTotalInCents;
  const unaccountedInCents = totalInCents - compositionTotalInCents;
  if (unaccountedInCents > 0) warnings.push("unaccounted_positive");
  if (unaccountedInCents < 0) warnings.push("composition_exceeds_total");

  const breakdowns = participantIds.map(emptyBreakdown);
  // Items portion: in Items mode each person carries what they
  // ordered. In every other mode the items are evidence and their
  // subtotal is attributed by the split basis, so the breakdown
  // still explains the final amounts.
  const itemPortion = mode === "items"
    ? itemShares
    : allocateSigned(itemsSubtotalInCents, basis);
  itemPortion.forEach((amount, i) => { breakdowns[i].itemsInCents = amount; });

  const allCharges = [...charges];
  if (unaccountedInCents !== 0) {
    allCharges.push({
      kind: "unaccounted",
      label: DEFAULT_CHARGE_LABEL.unaccounted,
      amountInCents: unaccountedInCents,
      allocation: "inherit",
      selectedUserIds: [],
      source: "inferred",
      sortOrder: charges.length,
    });
  }
  for (const charge of allCharges) {
    const weights = chargeWeights(charge, input, basis, itemsBasis);
    if (weights.every((w) => w === 0)) warnings.push("zero_basis_equal_fallback");
    const shares = allocateSigned(charge.amountInCents, weights);
    shares.forEach((amount, i) => addToBreakdown(breakdowns[i], charge.kind, amount));
  }

  let splits: ComposedShare[];
  if (mode === "exact") {
    // Exact final amounts are authoritative; the breakdown explains
    // them in the same proportion and any rounding residue lands in
    // the unaccounted column so each row sums to the exact amount.
    splits = participantIds.map((userId, i) => {
      const owed = input.values?.[userId] ?? 0;
      const breakdown = breakdowns[i];
      breakdown.unaccountedInCents += owed - breakdownSum(breakdown);
      return { userId, amountOwedInCents: owed, breakdown };
    });
  } else {
    splits = participantIds.map((userId, i) => ({
      userId,
      amountOwedInCents: breakdownSum(breakdowns[i]),
      breakdown: breakdowns[i],
    }));
  }
  if (splits.some((s) => s.amountOwedInCents < 0)) warnings.push("negative_share");
  const tipTotal = charges.filter((c) => c.kind === "tip").reduce((a, c) => a + c.amountInCents, 0);
  if (itemsSubtotalInCents > 0 && tipTotal > itemsSubtotalInCents * 0.4) warnings.push("large_tip");

  return {
    splits,
    itemsSubtotalInCents,
    chargesTotalInCents,
    unaccountedInCents,
    compositionTotalInCents,
    charges: allCharges,
    warnings: [...new Set(warnings)],
  };
}

/** Legacy itemized breakdown: items by assignees, the whole remainder
 *  as one equal-allocated unaccounted charge. Reproduces the
 *  pre-#360 equal-remainder balances cent-for-cent when the caller
 *  passes the legacy splits' participant order. */
export function legacyItemizedBreakdown(
  totalInCents: number,
  items: CompositionItem[],
  participantIds: string[],
): CompositionResult {
  const itemsSubtotalInCents = items.reduce((a, it) => a + it.amountInCents, 0);
  const remainder = totalInCents - itemsSubtotalInCents;
  return composeSplit({
    totalInCents,
    mode: "items",
    participantIds,
    items,
    charges: remainder !== 0
      ? [{
          kind: "unaccounted",
          label: "Tax, tip and extras",
          amountInCents: remainder,
          allocation: "equal",
          source: "legacy",
        }]
      : [],
  });
}

/** Tip from a percentage of a basis (pre-tax subtotal by default in
 *  the UI), rounded to the nearest minor unit. */
export function tipFromPercent(basisInCents: number, percent: number): number {
  if (!Number.isFinite(percent) || percent < 0) return 0;
  return Math.round((basisInCents * percent) / 100);
}

export interface SlipMergeInput {
  currentTotalInCents: number;
  currentTipInCents: number;
  /** Auto-gratuity / service charge already on the bill, if any. */
  serviceChargeInCents: number;
  itemsSubtotalInCents: number;
  slipTipInCents: number | null;
  slipTotalInCents: number | null;
  duplicateHash: boolean;
  merchantMismatch: boolean;
}

export interface SlipMergeProposal {
  /** Tip the slip proposes (printed, or inferred from the totals). */
  tipInCents: number | null;
  tipInferred: boolean;
  totalInCents: number | null;
  warnings: string[];
}

/** What scanning a signed slip proposes, and what to warn about
 *  before the user confirms. Never merges silently: the caller shows
 *  a confirmation sheet with Use both / Use total only / Cancel. */
export function proposeSlipMerge(input: SlipMergeInput): SlipMergeProposal {
  const warnings: string[] = [];
  let tipInCents = input.slipTipInCents;
  let tipInferred = false;
  if (tipInCents === null && input.slipTotalInCents !== null && input.slipTotalInCents > input.currentTotalInCents) {
    tipInCents = input.slipTotalInCents - input.currentTotalInCents;
    tipInferred = true;
  }
  if (input.duplicateHash) warnings.push("duplicate_slip");
  if (input.currentTipInCents > 0 && tipInCents !== null && tipInCents > 0) warnings.push("tip_already_present");
  if (input.serviceChargeInCents > 0 && tipInCents !== null && tipInCents > 0) warnings.push("service_charge_already_included");
  if (input.slipTotalInCents !== null && input.slipTotalInCents < input.currentTotalInCents) warnings.push("slip_total_lower");
  const basis = input.itemsSubtotalInCents > 0 ? input.itemsSubtotalInCents : input.currentTotalInCents;
  if (tipInCents !== null && basis > 0 && tipInCents > basis * 0.4) warnings.push("large_tip");
  if (input.merchantMismatch) warnings.push("merchant_mismatch");
  return { tipInCents, tipInferred, totalInCents: input.slipTotalInCents, warnings };
}

/** Per-person delta between two split sets (add-tip-later preview). */
export function splitDeltas(
  before: { userId: string; amountOwedInCents: number }[],
  after: { userId: string; amountOwedInCents: number }[],
): { userId: string; beforeInCents: number; afterInCents: number; deltaInCents: number }[] {
  const beforeById = new Map(before.map((s) => [s.userId, s.amountOwedInCents]));
  const seen = new Set<string>();
  const rows = after.map((s) => {
    seen.add(s.userId);
    const beforeInCents = beforeById.get(s.userId) ?? 0;
    return { userId: s.userId, beforeInCents, afterInCents: s.amountOwedInCents, deltaInCents: s.amountOwedInCents - beforeInCents };
  });
  for (const s of before) {
    if (!seen.has(s.userId)) {
      rows.push({ userId: s.userId, beforeInCents: s.amountOwedInCents, afterInCents: 0, deltaInCents: -s.amountOwedInCents });
    }
  }
  return rows;
}
