import { describe, expect, it } from "vitest";
import { friendLegendSettlements } from "@/lib/friend-legend";

// ux-audit #73: legend covered totals must reconcile with the headline
// once settlements exist: covered difference + paid - received = net.
describe("friendLegendSettlements", () => {
  it("no settlements: both zero, legend unchanged", () => {
    expect(friendLegendSettlements([])).toEqual({ receivedCents: 0, paidCents: 0 });
  });

  it("confirmed received settlement is the missing term (210 - 40 - 25 = 145)", () => {
    const s = friendLegendSettlements([{ fromMe: false, amountCents: 2500, status: "CONFIRMED" }]);
    expect(s).toEqual({ receivedCents: 2500, paidCents: 0 });
    expect(21000 - 4000 + s.paidCents - s.receivedCents).toBe(14500);
  });

  it("both directions stay gross, never netted", () => {
    expect(
      friendLegendSettlements([
        { fromMe: false, amountCents: 2500, status: "CONFIRMED" },
        { fromMe: true, amountCents: 1000, status: "CONFIRMED" },
      ]),
    ).toEqual({ receivedCents: 2500, paidCents: 1000 });
  });

  it("pending and voided move nothing and never appear; void-requested still counts", () => {
    expect(
      friendLegendSettlements([
        { fromMe: false, amountCents: 3000, status: "PENDING" },
        { fromMe: true, amountCents: 3000, status: "VOIDED" },
        { fromMe: false, amountCents: 700, status: "VOID_REQUESTED" },
      ]),
    ).toEqual({ receivedCents: 700, paidCents: 0 });
  });
});
