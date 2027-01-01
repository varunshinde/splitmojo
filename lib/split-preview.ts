import { computeSplit, type SplitShare } from "./splits";
import { currencyDecimals, minorPerMajor } from "./currency";
import { hasSubMinorUnit } from "./validate";

/** Grouped bare amount for exact-split errors (#131), in the
 *  currency's own precision (#185). */
function grouped(cents: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  const scale = minorPerMajor(currency);
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / scale).toLocaleString("en-US");
  return decimals === 0 ? whole : `${whole}.${String(abs % scale).padStart(decimals, "0")}`;
}

export type SplitMode = "items" | "equal" | "exact" | "percentage" | "shares";

export interface SplitPreview {
  shares: SplitShare[];
  error: string | null;
}

function numericValue(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Live preview for split forms. This deliberately delegates all money
 * math to computeSplit so the preview can never drift from the server.
 */
export function splitPreview({
  amountCents,
  mode,
  participantIds,
  values,
  currency = "USD",
}: {
  amountCents: number | null;
  mode: SplitMode;
  participantIds: string[];
  values: Record<string, string>;
  currency?: string;
}): SplitPreview {
  if (participantIds.length === 0) {
    return { shares: [], error: "Choose at least one person to split with." };
  }
  if (amountCents === null) {
    return { shares: [], error: "Enter an amount to see each person's share." };
  }
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    return { shares: [], error: "Amount must be more than zero." };
  }

  if (mode === "exact") {
    if (participantIds.some((userId) => hasSubMinorUnit(values[userId] ?? "", currency))) {
      const decimals = currencyDecimals(currency);
      return {
        shares: [],
        error: decimals === 0
          ? `Exact amounts are whole ${currency} — no decimal places.`
          : `Exact amounts can have at most ${decimals} decimal places.`,
      };
    }
    const shares = participantIds.map((userId) => ({
      userId,
      amountOwedInCents: Math.round(numericValue(values[userId]) * minorPerMajor(currency)),
    }));
    const allocated = shares.reduce((sum, share) => sum + share.amountOwedInCents, 0);
    if (shares.some((share) => share.amountOwedInCents < 0)) {
      return { shares, error: "Exact amounts cannot be negative." };
    }
    if (allocated !== amountCents) {
      const difference = amountCents - allocated;
      return {
        shares,
        error:
          difference > 0
            ? `${grouped(difference, currency)} still needs to be assigned.`
            : `${grouped(Math.abs(difference), currency)} over the total.`,
      };
    }
    return { shares: computeSplit(amountCents, mode, shares), error: null };
  }

  if (mode === "percentage") {
    const parts = participantIds.map((userId) => ({
      userId,
      percentage: Math.trunc(numericValue(values[userId])),
    }));
    const total = parts.reduce((sum, part) => sum + part.percentage, 0);
    if (parts.some((part) => part.percentage < 0 || part.percentage > 100)) {
      return { shares: [], error: "Each percentage must be between 0 and 100." };
    }
    if (total !== 100) {
      return { shares: [], error: `Percentages add up to ${total}%: they need to total 100%.` };
    }
    return { shares: computeSplit(amountCents, mode, parts), error: null };
  }

  if (mode === "shares") {
    const parts = participantIds.map((userId) => ({
      userId,
      shares: Math.trunc(numericValue(values[userId] ?? "1")),
    }));
    // #360: an explicit 0 weight is allowed (that person carries no
    // tax/tip either); all-zero is the only impossible case.
    if (parts.some((part) => part.shares < 0 || part.shares > 1000)) {
      return { shares: [], error: "Each share weight must be between 0 and 1000." };
    }
    if (parts.every((part) => part.shares === 0)) {
      return { shares: [], error: "At least one share weight must be more than zero." };
    }
    const weightSum = parts.reduce((a, part) => a + part.shares, 0);
    const shares = parts.map((part) => ({
      userId: part.userId,
      amountOwedInCents: Math.floor((amountCents * part.shares) / weightSum),
    }));
    let remainder = amountCents - shares.reduce((a, x) => a + x.amountOwedInCents, 0);
    const order = parts
      .map((part, i) => ({ i, frac: (amountCents * part.shares) / weightSum - shares[i].amountOwedInCents }))
      .sort((a, b) => b.frac - a.frac || a.i - b.i);
    for (const { i } of order) {
      if (remainder <= 0) break;
      shares[i].amountOwedInCents += 1;
      remainder -= 1;
    }
    return { shares, error: null };
  }

  if (mode === "items") {
    // Item-driven shares come from composeSplit in the form; the
    // generic preview has no items to work from.
    return { shares: [], error: null };
  }

  return { shares: computeSplit(amountCents, mode, participantIds), error: null };
}
