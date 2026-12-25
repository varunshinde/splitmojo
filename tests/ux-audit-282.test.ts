import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #282: add expense from a group page must default to the group's
// base currency, not the user's default currency.
const src = readFileSync("components/AddExpenseForm.tsx", "utf8");

describe("#282 group-context currency default", () => {
  it("seeds currency from the preselected group before the user default", () => {
    expect(src).toContain(
      "preselectedGroup?.baseCurrency ?? me.defaultCurrency ?? \"USD\"",
    );
    // Never seed from groups[0]: with no preselection the form opens
    // in Friends context and must keep the user's default.
    expect(src).not.toContain("groups[0]?.baseCurrency");
  });

  it("toggling to A group adopts the shown group's base; back to Friends restores the user default", () => {
    expect(src).toContain("if (g) followCurrency(g.baseCurrency)");
    expect(src).toContain("if (nextGroup) followCurrency(nextGroup.baseCurrency)");
    expect(src).toContain('followCurrency(me.defaultCurrency ?? "USD")');
    // Re-tapping the active context must not clobber a manual pick.
    expect(src).toContain('context !== "friends"');
    expect(src).toContain('context !== "group"');
  });

  it("manual override stays free: no effect syncing currency to context/group", () => {
    expect(src).not.toMatch(/useEffect\([^)]*setCurrency/s);
    expect(src).toContain("setCurrency(code); setPickedCurrency(true);");
  });

  it("keeps the currency once an amount, a pick or scanned items are in it", () => {
    expect(src).toContain(
      'if (pickedCurrency || amount.trim() !== "" || scanItems.length > 0) return;',
    );
    // Every context switch goes through the guard; only the guard and the
    // picker set the currency directly.
    expect(src.match(/setCurrency\(/g)).toHaveLength(2);
  });
});
