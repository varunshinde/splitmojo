import { netBetween, type BalanceExpense, type BalanceSettlement } from "./balances";
import { computeBalances, computeSimplifiedDebts, type DebtTransfer } from "./debt";

// Settlement scopes (#125). A group is a clearing pool, not a bundle
// of pairwise debts: the in-group figure between two people is the
// simplest-plan transfer between them (debtor -> creditor within the
// group), never the direct pairwise ledger — otherwise a simplified
// group payment (B pays C for A) leaves phantom pairwise demands
// after the group is settled. Outside groups stays pairwise.
// Breakdown rows sum to the overall with that person, by construction.
// All inputs are pre-converted to ONE currency by the caller
// (lib/convert.ts); this module never adds cents across currencies.

export interface ScopeGroupInput {
  id: string;
  name: string;
  expenses: BalanceExpense[];
  settlements: BalanceSettlement[];
}

export type ScopeKey = "outside" | `group:${string}`;

export interface ScopeRow {
  key: ScopeKey;
  groupId: string | null;
  label: string;
  /** Signed net vs the other person: + = they owe me, - = I owe them. */
  netCents: number;
  /** Group rows only: my pool net and their pool net in that group. */
  myGroupNetCents?: number;
  otherGroupNetCents?: number;
  /** Group rows only: every member net is zero. */
  groupAllSettled?: boolean;
}

const counts = (s: BalanceSettlement) =>
  !s.status || s.status === "CONFIRMED" || s.status === "VOID_REQUESTED";

/** Member pool nets for one group: expenses + confirmed settlements. */
export function groupMemberNets(
  expenses: BalanceExpense[],
  settlements: BalanceSettlement[],
): Map<string, number> {
  const nets = computeBalances(expenses);
  for (const s of settlements) {
    if (!counts(s)) continue;
    nets.set(s.fromUserId, (nets.get(s.fromUserId) ?? 0) + s.amountInCents);
    nets.set(s.toUserId, (nets.get(s.toUserId) ?? 0) - s.amountInCents);
  }
  return nets;
}

/** Simplest settle plan for one group (within group + one currency). */
export function groupSettlePlan(
  expenses: BalanceExpense[],
  settlements: BalanceSettlement[],
): { nets: Map<string, number>; plan: DebtTransfer[] } {
  const nets = groupMemberNets(expenses, settlements);
  // Conversion rounding can leave a cent or two of drift in the pool
  // total; simplification needs an exact zero sum. Absorb drift into
  // the largest absolute net (displayed member nets keep the drift).
  const total = [...nets.values()].reduce((sum, v) => sum + v, 0);
  const planNets = new Map(nets);
  if (total !== 0 && planNets.size > 0) {
    const [largest] = [...planNets.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    planNets.set(largest[0], largest[1] - total);
  }
  return { nets, plan: computeSimplifiedDebts(planNets) };
}

/**
 * Scope breakdown between me and one other person. `outsideExpenses` /
 * `outsideSettlements` are the pair's groupId=null rows (pre-converted);
 * `groups` are the groups both people belong to, with ALL group
 * expenses/settlements (pool math needs every member), pre-converted
 * to the same currency.
 */
export function scopeBreakdown(
  meId: string,
  otherId: string,
  outsideExpenses: BalanceExpense[],
  outsideSettlements: BalanceSettlement[],
  groups: ScopeGroupInput[],
): { rows: ScopeRow[]; totalCents: number } {
  const rows: ScopeRow[] = [
    {
      key: "outside",
      groupId: null,
      label: "Outside groups",
      netCents: netBetween(meId, otherId, outsideExpenses, outsideSettlements),
    },
  ];
  for (const group of groups) {
    const { nets, plan } = groupSettlePlan(group.expenses, group.settlements);
    let netCents = 0;
    for (const transfer of plan) {
      if (transfer.from === otherId && transfer.to === meId) netCents += transfer.amountInCents;
      else if (transfer.from === meId && transfer.to === otherId) netCents -= transfer.amountInCents;
    }
    rows.push({
      key: `group:${group.id}`,
      groupId: group.id,
      label: `In ${group.name}`,
      netCents,
      myGroupNetCents: nets.get(meId) ?? 0,
      otherGroupNetCents: nets.get(otherId) ?? 0,
      groupAllSettled: [...nets.values()].every((v) => v === 0),
    });
  }
  return { rows, totalCents: rows.reduce((sum, row) => sum + row.netCents, 0) };
}

export interface ScopeLeg {
  key: ScopeKey;
  groupId: string | null;
  label: string;
  amountCents: number;
}

export interface ScopeAllocation {
  legs: ScopeLeg[];
  /** Remaining signed net per scope after this payment confirms. */
  residuals: { key: ScopeKey; label: string; remainingCents: number }[];
  excessCents: number;
}

/**
 * Allocate one "Everything" payment across scopes. Same-sign scopes
 * fill in a fixed order — origin scope first, then other groups
 * largest first, outside groups last — one settlement row per scope.
 * Opposing scopes are untouched and remain as explicit residuals: one
 * net payment cannot zero both directions, and inventing an
 * opposite-direction row would fabricate a payment that never
 * happened. Overpay excess lands outside groups so a settled group
 * stays settled.
 */
export function allocateScopes(
  rows: ScopeRow[],
  opts: { amountCents: number; youPay: boolean; originKey: ScopeKey },
): ScopeAllocation {
  const direction = opts.youPay ? -1 : 1;
  const fillable = rows
    .filter((row) => Math.sign(row.netCents) === direction)
    .sort((a, b) => {
      if (a.key === opts.originKey) return -1;
      if (b.key === opts.originKey) return 1;
      if (a.key === "outside") return 1;
      if (b.key === "outside") return -1;
      return Math.abs(b.netCents) - Math.abs(a.netCents);
    });
  const legs: ScopeLeg[] = [];
  const allocated = new Map<ScopeKey, number>();
  let remaining = opts.amountCents;
  for (const row of fillable) {
    if (remaining <= 0) break;
    const amount = Math.min(remaining, Math.abs(row.netCents));
    if (amount <= 0) continue;
    legs.push({ key: row.key, groupId: row.groupId, label: row.label, amountCents: amount });
    allocated.set(row.key, amount);
    remaining -= amount;
  }
  const excessCents = remaining;
  if (excessCents > 0) {
    const outside = legs.find((leg) => leg.key === "outside");
    if (outside) outside.amountCents += excessCents;
    else legs.push({ key: "outside", groupId: null, label: "Outside groups", amountCents: excessCents });
    allocated.set("outside", (allocated.get("outside") ?? 0) + excessCents);
  }
  const residuals = rows.map((row) => ({
    key: row.key,
    label: row.label,
    remainingCents: row.netCents - direction * (allocated.get(row.key) ?? 0),
  }));
  if (!rows.some((row) => row.key === "outside")) {
    residuals.push({ key: "outside", label: "Outside groups", remainingCents: -direction * (allocated.get("outside") ?? 0) });
  }
  return { legs, residuals, excessCents };
}
