import { hasSubMinorUnit, parseAmountCents } from "./validate";
import { amountStep, currencyDecimals, maxMinorFor, minorToInputText } from "./currency";
import { formatMoney } from "./format";

// Pure logic for the settle-up ritual surface: amount validation and
// the plain-language sentences around it. Settlement semantics are
// unchanged — the server (recordSettlementForm) still accepts any
// positive amount up to the sanity bound, including partial payments
// and overpayments; a recorded payment counts only once the other
// party confirms it.

export type SettleAmountKind = "exact" | "partial" | "overpay";

export type SettleAmountCheck =
  | {
      ok: true;
      cents: number;
      kind: SettleAmountKind;
      /** Balance left after this payment, in cents. Negative = overpaid
       *  by that much (the direction flips once confirmed). */
      remainingCents: number;
    }
  | { ok: false; error: string };

/**
 * Validate an editable settle amount against the outstanding balance
 * (absolute cents). Mirrors the server rule: positive, at most the
 * sanity bound. Partial and overpay are allowed and classified so the
 * copy can say exactly what will happen.
 */
export function checkSettleAmount(raw: string, balanceCents: number, currency = "USD"): SettleAmountCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Enter an amount." };
  const n = Number(trimmed);
  const example = minorToInputText(Math.abs(balanceCents) || 4250, currency);
  if (!Number.isFinite(n)) return { ok: false, error: `Enter an amount like ${example}.` };
  const decimals = currencyDecimals(currency);
  if (hasSubMinorUnit(trimmed, currency)) {
    return {
      ok: false,
      error: decimals === 0
        ? `Enter a whole amount — ${currency} has no smaller unit, so no decimal places.`
        : `Enter an amount with at most ${decimals === 2 ? "two" : decimals} decimal places — the smallest amount is ${amountStep(currency)}.`,
    };
  }
  let cents: number;
  try {
    cents = parseAmountCents(trimmed, currency);
  } catch {
    return n <= 0
      ? { ok: false, error: "Amount must be more than zero." }
      : { ok: false, error: `Amount must be at most ${formatMoney(maxMinorFor(currency), currency)}.` };
  }
  const balance = Math.abs(balanceCents);
  const kind: SettleAmountKind = cents === balance ? "exact" : cents < balance ? "partial" : "overpay";
  return { ok: true, cents, kind, remainingCents: balance - cents };
}

export interface SettleCopyInput {
  /** First name or full name of the other person. */
  otherName: string;
  /** True when the viewer is the one paying. */
  youPay: boolean;
  currency: string;
  check: SettleAmountCheck;
  /** Group name when settling inside a group, else null. */
  groupName?: string | null;
  /** Explicit scope phrase, e.g. "outside groups" (#125). Wins over groupName. */
  scopeLabel?: string | null;
}

/**
 * The one plain sentence under the avatars. Literal, direction in
 * words, and explicit about partial/overpay outcomes and the
 * confirmation step.
 */
export function settleSentence({ otherName, youPay, currency, check, groupName, scopeLabel }: SettleCopyInput): string {
  const scope = scopeLabel ? ` ${scopeLabel}` : groupName ? ` in ${groupName}` : " between you two";
  if (!check.ok) {
    return youPay
      ? `Record a payment to ${otherName}. ${otherName} confirms it before balances move.`
      : `Record a payment from ${otherName}. ${otherName} confirms it before balances move.`;
  }
  const amount = formatMoney(check.cents, currency);
  const verb = youPay ? `Paying ${otherName} ${amount}` : `${otherName} paying you ${amount}`;
  if (check.kind === "exact") {
    return `${verb} clears everything${scope}, once ${otherName} confirms.`;
  }
  if (check.kind === "partial") {
    const left = formatMoney(check.remainingCents, currency);
    return youPay
      ? `${verb} leaves ${left} still to settle${scope}, once ${otherName} confirms.`
      : `${verb} leaves ${left} still owed to you${scope}, once ${otherName} confirms.`;
  }
  const extra = formatMoney(-check.remainingCents, currency);
  return youPay
    ? `${verb} is ${extra} more than you owe${scope} — once confirmed, ${otherName} will owe you ${extra}.`
    : `${verb} is ${extra} more than ${otherName} owes${scope} — once confirmed, you will owe ${otherName} ${extra}.`;
}

/** Literal primary-button label; the amount updates live as it is edited. */
export function settleButtonLabel(otherName: string, youPay: boolean, currency: string, check: SettleAmountCheck): string {
  if (!check.ok) return youPay ? `Pay ${otherName}` : `Record payment from ${otherName}`;
  const amount = formatMoney(check.cents, currency);
  return youPay ? `Pay ${otherName} ${amount}` : `Record ${otherName} paid you ${amount}`;
}
