import { describe, expect, it } from "vitest";
import { allocateScopes, groupSettlePlan, scopeBreakdown, type ScopeRow } from "../lib/scopes";

// #125: group settlement is its own scope. The in-group figure is the
// simplest-plan transfer, so a settled group leaves no phantom
// pairwise demand; allocation fills same-sign scopes and leaves
// opposing scopes as explicit residuals.

const expense = (paidById: string, splits: [string, number][], groupId: string | null = null) => ({
  paidById,
  groupId,
  splits: splits.map(([userId, amountOwedInCents]) => ({ userId, amountOwedInCents })),
});
const settlement = (
  fromUserId: string,
  toUserId: string,
  amountInCents: number,
  groupId: string | null = null,
  status = "CONFIRMED",
) => ({ fromUserId, toUserId, amountInCents, groupId, status });

// Goa: me paid 90 (30 ea), priya paid 60 (20 ea), jordan paid 30 (10 ea)
// Pool nets: me +30, priya 0, jordan -30. Plan: jordan -> me 30.
const goa = {
  id: "goa",
  name: "Goa Trip",
  expenses: [
    expense("me", [["me", 3000], ["priya", 3000], ["jordan", 3000]], "goa"),
    expense("priya", [["me", 2000], ["priya", 2000], ["jordan", 2000]], "goa"),
    expense("jordan", [["me", 1000], ["priya", 1000], ["jordan", 1000]], "goa"),
  ],
  settlements: [] as ReturnType<typeof settlement>[],
};

describe("scopeBreakdown (#125)", () => {
  it("rows sum to the overall; group figure is the plan transfer", () => {
    const outside = [expense("me", [["me", 2500], ["priya", 2500]])];
    const { rows, totalCents } = scopeBreakdown("me", "priya", outside, [], [goa]);
    expect(rows.find((r) => r.key === "outside")?.netCents).toBe(2500);
    // Priya's pool net is 0, so no plan transfer with me — even though
    // the direct ledger (I covered her 30, she covered me 20) says +10.
    expect(rows.find((r) => r.key === "group:goa")?.netCents).toBe(0);
    expect(totalCents).toBe(2500);

    const jordan = scopeBreakdown("me", "jordan", [], [], [goa]);
    expect(jordan.rows.find((r) => r.key === "group:goa")?.netCents).toBe(3000);
    expect(jordan.totalCents).toBe(3000);
  });

  it("a confirmed group settlement settles the group and leaves outside untouched", () => {
    const settledGoa = { ...goa, settlements: [settlement("jordan", "me", 3000, "goa")] };
    const outside = [expense("jordan", [["me", 1500], ["jordan", 1500]])];
    const { rows, totalCents } = scopeBreakdown("me", "jordan", outside, [], [settledGoa]);
    const group = rows.find((r) => r.key === "group:goa");
    expect(group?.netCents).toBe(0);
    expect(group?.groupAllSettled).toBe(true);
    expect(rows.find((r) => r.key === "outside")?.netCents).toBe(-1500);
    expect(totalCents).toBe(-1500);
  });

  it("pending group settlements move nothing; void-requested still counts", () => {
    const pending = { ...goa, settlements: [settlement("jordan", "me", 3000, "goa", "PENDING")] };
    expect(scopeBreakdown("me", "jordan", [], [], [pending]).totalCents).toBe(3000);
    const voidRequested = { ...goa, settlements: [settlement("jordan", "me", 3000, "goa", "VOID_REQUESTED")] };
    expect(scopeBreakdown("me", "jordan", [], [], [voidRequested]).totalCents).toBe(0);
  });

  it("simplified third-party payment creates no phantom demand", () => {
    // A paid for B 10, C paid for A 10: nets A 0, B -10, C +10, plan B -> C.
    const group = {
      id: "g",
      name: "G",
      expenses: [
        expense("a", [["b", 1000]], "g"),
        expense("c", [["a", 1000]], "g"),
      ],
      settlements: [settlement("b", "c", 1000, "g")],
    };
    for (const [me, other] of [["b", "a"], ["c", "b"], ["a", "c"]] as const) {
      const { rows, totalCents } = scopeBreakdown(me, other, [], [], [group]);
      expect(rows.find((r) => r.key === "group:g")?.groupAllSettled).toBe(true);
      expect(totalCents).toBe(0);
    }
  });

  it("group plan stays within the group and sums to zero", () => {
    const { nets, plan } = groupSettlePlan(goa.expenses, goa.settlements);
    expect([...nets.values()].reduce((a, b) => a + b, 0)).toBe(0);
    expect(plan).toEqual([{ from: "jordan", to: "me", amountInCents: 3000 }]);
  });
});

describe("allocateScopes (#125)", () => {
  const rows: ScopeRow[] = [
    { key: "outside", groupId: null, label: "Outside groups", netCents: -2500 },
    { key: "group:goa", groupId: "goa", label: "In Goa Trip", netCents: -4000 },
    { key: "group:apt", groupId: "apt", label: "In Apartment", netCents: -1000 },
  ];

  it("same-sign Everything zeroes every scope, origin first, outside last", () => {
    const { legs, residuals } = allocateScopes(rows, { amountCents: 7500, youPay: true, originKey: "group:apt" });
    expect(legs.map((l) => [l.key, l.amountCents])).toEqual([
      ["group:apt", 1000],
      ["group:goa", 4000],
      ["outside", 2500],
    ]);
    expect(residuals.every((r) => r.remainingCents === 0)).toBe(true);
  });

  it("partial fills origin first and leaves the rest as residuals", () => {
    const { legs, residuals } = allocateScopes(rows, { amountCents: 1500, youPay: true, originKey: "group:goa" });
    expect(legs).toEqual([{ key: "group:goa", groupId: "goa", label: "In Goa Trip", amountCents: 1500 }]);
    expect(residuals.find((r) => r.key === "group:goa")?.remainingCents).toBe(-2500);
    expect(residuals.find((r) => r.key === "outside")?.remainingCents).toBe(-2500);
  });

  it("opposing scopes stay as explicit residuals, never fabricated rows", () => {
    const opposing: ScopeRow[] = [
      { key: "outside", groupId: null, label: "Outside groups", netCents: 3000 },
      { key: "group:goa", groupId: "goa", label: "In Goa Trip", netCents: -10000 },
    ];
    // Everything total: I owe 7000 net. Paying it cannot zero both.
    const { legs, residuals } = allocateScopes(opposing, { amountCents: 7000, youPay: true, originKey: "group:goa" });
    expect(legs).toEqual([{ key: "group:goa", groupId: "goa", label: "In Goa Trip", amountCents: 7000 }]);
    expect(residuals.find((r) => r.key === "group:goa")?.remainingCents).toBe(-3000);
    expect(residuals.find((r) => r.key === "outside")?.remainingCents).toBe(3000);
  });

  it("overpay excess lands outside groups so settled groups stay settled", () => {
    const { legs, excessCents, residuals } = allocateScopes(rows, { amountCents: 9000, youPay: true, originKey: "group:goa" });
    expect(excessCents).toBe(1500);
    expect(legs.find((l) => l.key === "outside")?.amountCents).toBe(4000);
    expect(residuals.find((r) => r.key === "group:goa")?.remainingCents).toBe(0);
    expect(residuals.find((r) => r.key === "outside")?.remainingCents).toBe(1500);
  });

  it("receiving direction allocates only owed-to-me scopes", () => {
    const mixed: ScopeRow[] = [
      { key: "outside", groupId: null, label: "Outside groups", netCents: 2000 },
      { key: "group:goa", groupId: "goa", label: "In Goa Trip", netCents: -5000 },
    ];
    const { legs } = allocateScopes(mixed, { amountCents: 2000, youPay: false, originKey: "outside" });
    expect(legs).toEqual([{ key: "outside", groupId: null, label: "Outside groups", amountCents: 2000 }]);
  });
});
