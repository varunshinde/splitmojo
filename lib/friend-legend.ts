/**
 * Friend hero legend settlement totals (ux-audit #73). The covered-for
 * legend is gross expense coverage; when settlements moved the balance
 * the legend must name them or its arithmetic contradicts the headline
 * (covered difference + paid - received = headline net). Only
 * settlements that count toward the balance appear: CONFIRMED and
 * VOID_REQUESTED, mirroring settlementDelta on the friend page.
 * Amounts arrive already converted to the viewer's currency, per item,
 * so rounding matches the headline exactly. Both directions stay
 * gross, never netted.
 */
export function friendLegendSettlements(
  settlements: { fromMe: boolean; amountCents: number; status: string }[],
): { receivedCents: number; paidCents: number } {
  let receivedCents = 0;
  let paidCents = 0;
  for (const s of settlements) {
    if (s.status !== "CONFIRMED" && s.status !== "VOID_REQUESTED") continue;
    if (s.fromMe) paidCents += s.amountCents;
    else receivedCents += s.amountCents;
  }
  return { receivedCents, paidCents };
}
