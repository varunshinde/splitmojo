import { formatMoney } from "@/lib/format";

/**
 * Group coin card subline. Paid/share are expense-only figures, so when
 * confirmed settlements moved the balance the subline must say so —
 * otherwise "paid 480 · share 460" reads as arithmetic that contradicts
 * a headline balance flipped by a settlement.
 */
export function groupCoinSubline({
  paidCents,
  shareCents,
  settlementsReceivedCents,
  settlementsPaidCents,
  currency,
}: {
  paidCents: number;
  shareCents: number;
  settlementsReceivedCents: number;
  settlementsPaidCents: number;
  currency: string;
}): string {
  const parts = [
    `You paid ${formatMoney(paidCents, currency)}`,
    `your share was ${formatMoney(shareCents, currency)}`,
  ];
  if (settlementsReceivedCents > 0) {
    parts.push(`you received ${formatMoney(settlementsReceivedCents, currency)} in settlements`);
  }
  if (settlementsPaidCents > 0) {
    parts.push(`you paid ${formatMoney(settlementsPaidCents, currency)} in settlements`);
  }
  return parts.join(" · ");
}
