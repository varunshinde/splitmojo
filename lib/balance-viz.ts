// Pure helpers for balance visualization — integer cents only.
// Sign convention matches lib/balances.ts: positive = counterparty owes
// the viewer, negative = viewer owes the counterparty.

/**
 * Width of a diverging balance bar as a percentage of its half-track
 * (0-100). Scaled against the largest absolute balance in the list so
 * magnitudes compare honestly; a non-zero balance always shows at
 * least a sliver so it never reads as settled.
 */
export function barWidthPercent(valueCents: number, maxAbsCents: number): number {
  if (valueCents === 0 || maxAbsCents <= 0) return 0;
  const pct = (Math.abs(valueCents) / maxAbsCents) * 100;
  return Math.min(100, Math.max(3, pct));
}

/** Largest absolute value in a set of balances (0 when empty/all zero). */
export function maxAbsBalance(values: Iterable<number>): number {
  let max = 0;
  for (const v of values) max = Math.max(max, Math.abs(v));
  return max;
}

/**
 * The "needs attention" queue: the largest outstanding balances first
 * (either direction), zero balances excluded. Ties keep input order.
 */
export function settleQueue<T extends { netCents: number }>(rows: T[], limit = 3): T[] {
  return rows
    .filter((r) => r.netCents !== 0)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => Math.abs(b.r.netCents) - Math.abs(a.r.netCents) || a.i - b.i)
    .slice(0, limit)
    .map(({ r }) => r);
}

export interface LedgerEvent {
  /** When the event happened (expense date / settlement recorded time). */
  at: Date;
  /**
   * Effect on the viewer's net balance, in cents: positive means the
   * counterparty owes the viewer more (or the viewer owes less).
   * Zero for history-only events (voided expense, pending settlement).
   */
  deltaCents: number;
}

/**
 * Attach the running balance after each event. Input may be in any
 * order; output is newest first for display. Events at the same
 * instant keep their relative input order chronologically, so the
 * final running balance equals the sum of all deltas.
 */
export function withRunningBalance<T extends LedgerEvent>(
  events: T[],
): (T & { balanceAfterCents: number })[] {
  const chronological = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.at.getTime() - b.e.at.getTime() || a.i - b.i);
  let balance = 0;
  const out: (T & { balanceAfterCents: number })[] = [];
  for (const { e } of chronological) {
    balance += e.deltaCents;
    out.push({ ...e, balanceAfterCents: balance });
  }
  return out.reverse();
}
