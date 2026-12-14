import { describe, it, expect } from "vitest";
import { ledgerDotKind, withRunningBalance } from "../lib/balance-viz";

const at = (day: number) => new Date(Date.UTC(2026, 0, day));

describe("friend story timeline (pure)", () => {
  it("dot color follows balance direction; settlements stay neutral", () => {
    expect(ledgerDotKind("expense", 6400)).toBe("owed-more"); // friend owes you more
    expect(ledgerDotKind("expense", -6400)).toBe("owe-more"); // you owe more
    expect(ledgerDotKind("expense", 0)).toBe("neutral"); // voided / third-party
    expect(ledgerDotKind("settlement", 6400)).toBe("neutral");
    expect(ledgerDotKind("settlement", -6400)).toBe("neutral");
  });

  it("running balance after each entry, newest first, final equals net", () => {
    const ledger = withRunningBalance([
      { at: at(3), deltaCents: -2000 }, // you owe 20
      { at: at(1), deltaCents: 6400 }, // friend owes you 64
      { at: at(2), deltaCents: 12200 }, // friend owes you 186 total
      { at: at(4), deltaCents: 2000 }, // settlement back to 186
    ]);
    expect(ledger.map((e) => e.balanceAfterCents)).toEqual([18600, 16600, 18600, 6400]);
    expect(ledger[0].balanceAfterCents).toBe(6400 + 12200 - 2000 + 2000);
  });

  it("initial balance seeds older history so displayed balances stay exact", () => {
    // Older (not rendered) history netted +100.00; rendered entries
    // must still show true balances, ending at the hero net.
    const ledger = withRunningBalance(
      [
        { at: at(10), deltaCents: 8600 },
        { at: at(12), deltaCents: 0 }, // pending settlement: no effect
      ],
      10000,
    );
    expect(ledger.map((e) => e.balanceAfterCents)).toEqual([18600, 18600]);
  });

  it("slicing the rendered window keeps each balance-after exact", () => {
    const events = Array.from({ length: 200 }, (_, i) => ({ at: at(1 + i), deltaCents: 100 }));
    const full = withRunningBalance(events);
    const shown = full.slice(0, 150);
    expect(shown[0].balanceAfterCents).toBe(20000);
    expect(shown[149].balanceAfterCents).toBe(5100);
  });
});
