import { describe, expect, it } from "vitest";
import { groupCoinSubline } from "@/lib/group-subline";

describe("groupCoinSubline", () => {
  it("paid/share only when no settlements", () => {
    expect(
      groupCoinSubline({ paidCents: 48000, shareCents: 46000, settlementsReceivedCents: 0, settlementsPaidCents: 0, currency: "USD" }),
    ).toBe("You paid USD 480.00 · your share was USD 460.00");
  });

  it("names received settlements so the headline balance adds up", () => {
    expect(
      groupCoinSubline({ paidCents: 48000, shareCents: 46000, settlementsReceivedCents: 4000, settlementsPaidCents: 0, currency: "USD" }),
    ).toBe("You paid USD 480.00 · your share was USD 460.00 · you received USD 40.00 in settlements");
  });

  it("names paid settlements", () => {
    expect(
      groupCoinSubline({ paidCents: 1000, shareCents: 5000, settlementsReceivedCents: 0, settlementsPaidCents: 4000, currency: "EUR" }),
    ).toBe("You paid EUR 10.00 · your share was EUR 50.00 · you paid EUR 40.00 in settlements");
  });

  it("names both directions when both exist", () => {
    const line = groupCoinSubline({ paidCents: 0, shareCents: 0, settlementsReceivedCents: 2500, settlementsPaidCents: 1000, currency: "USD" });
    expect(line).toContain("you received USD 25.00 in settlements");
    expect(line).toContain("you paid USD 10.00 in settlements");
  });
});
