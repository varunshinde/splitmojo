import { describe, it, expect } from "vitest";
import { barWidthPercent, maxAbsBalance, settleQueue, withRunningBalance } from "../lib/balance-viz";

// Pure visualization math: bar scaling, settle-queue selection and the
// friend-page running-balance ledger. No database involved.

describe("barWidthPercent", () => {
  it("scales against the largest balance in the list", () => {
    expect(barWidthPercent(5000, 10000)).toBe(50);
    expect(barWidthPercent(-10000, 10000)).toBe(100);
    expect(barWidthPercent(10000, 10000)).toBe(100);
  });

  it("zero balance or empty scale renders no bar", () => {
    expect(barWidthPercent(0, 10000)).toBe(0);
    expect(barWidthPercent(5000, 0)).toBe(0);
  });

  it("a tiny non-zero balance still shows a sliver", () => {
    expect(barWidthPercent(1, 1_000_000)).toBe(3);
    expect(barWidthPercent(-1, 1_000_000)).toBe(3);
  });
});

describe("maxAbsBalance", () => {
  it("finds the largest magnitude, ignoring sign", () => {
    expect(maxAbsBalance([100, -4200, 300])).toBe(4200);
    expect(maxAbsBalance([])).toBe(0);
    expect(maxAbsBalance([0, 0])).toBe(0);
  });
});

describe("settleQueue", () => {
  const rows = [
    { id: "a", netCents: 1200 },
    { id: "b", netCents: -8600 },
    { id: "c", netCents: 0 },
    { id: "d", netCents: 4200 },
    { id: "e", netCents: -4200 },
  ];

  it("picks the largest outstanding balances in either direction", () => {
    expect(settleQueue(rows).map((r) => r.id)).toEqual(["b", "d", "e"]);
  });

  it("excludes settled rows and respects the limit", () => {
    expect(settleQueue(rows, 2).map((r) => r.id)).toEqual(["b", "d"]);
    expect(settleQueue([{ id: "x", netCents: 0 }])).toEqual([]);
    expect(settleQueue([])).toEqual([]);
  });

  it("ties keep input order", () => {
    expect(settleQueue(rows, 4).map((r) => r.id)).toEqual(["b", "d", "e", "a"]);
  });
});

describe("withRunningBalance", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));

  it("accumulates chronologically and returns newest first", () => {
    const out = withRunningBalance([
      { id: "settle", at: at(3), deltaCents: -4200 },
      { id: "dinner", at: at(1), deltaCents: 6000 },
      { id: "taxi", at: at(2), deltaCents: -1800 },
    ]);
    expect(out.map((e) => [e.id, e.balanceAfterCents])).toEqual([
      ["settle", 0],
      ["taxi", 4200],
      ["dinner", 6000],
    ]);
  });

  it("zero-delta history events keep the running balance unchanged", () => {
    const out = withRunningBalance([
      { id: "voided", at: at(2), deltaCents: 0 },
      { id: "dinner", at: at(1), deltaCents: 2500 },
    ]);
    expect(out.map((e) => [e.id, e.balanceAfterCents])).toEqual([
      ["voided", 2500],
      ["dinner", 2500],
    ]);
  });

  it("same-instant events keep input order and the total matches the sum", () => {
    const out = withRunningBalance([
      { id: "first", at: at(1), deltaCents: 1000 },
      { id: "second", at: at(1), deltaCents: -400 },
    ]);
    expect(out.map((e) => [e.id, e.balanceAfterCents])).toEqual([
      ["second", 600],
      ["first", 1000],
    ]);
  });

  it("empty history stays empty", () => {
    expect(withRunningBalance([])).toEqual([]);
  });
});
