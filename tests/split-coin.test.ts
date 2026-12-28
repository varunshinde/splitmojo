import { describe, expect, it } from "vitest";
import {
  MIN_COIN_SLIVER,
  chordOffsetForFraction,
  coinFraction,
  coinGeometry,
  segmentFraction,
} from "@/lib/split-coin";

describe("coinFraction", () => {
  it("is null when there are no balances (settled coin)", () => {
    expect(coinFraction(0, 0)).toBeNull();
  });

  it("is a full coin when one-sided", () => {
    expect(coinFraction(18600, 0)).toBe(1);
    expect(coinFraction(0, 14200)).toBe(0);
  });

  it("is 50/50 for equal sides and proportional otherwise", () => {
    expect(coinFraction(10000, 10000)).toBe(0.5);
    expect(coinFraction(23300, 16500)).toBeCloseTo(233 / 398, 10);
    expect(coinFraction(30000, 10000)).toBe(0.75);
  });

  it("clamps a tiny share to the minimum sliver while both sides are nonzero", () => {
    expect(coinFraction(100, 1000000)).toBe(MIN_COIN_SLIVER);
    expect(coinFraction(1000000, 100)).toBe(1 - MIN_COIN_SLIVER);
  });

  it("treats negative inputs as zero (defensive; totals are magnitudes)", () => {
    expect(coinFraction(-500, 0)).toBeNull();
    expect(coinFraction(500, -500)).toBe(1);
  });
});

describe("chord offset / segment fraction", () => {
  it("segmentFraction hits 0, 1/2, 1 at the rim and center", () => {
    expect(segmentFraction(-28, 28)).toBeCloseTo(0, 10);
    expect(segmentFraction(0, 28)).toBeCloseTo(0.5, 10);
    expect(segmentFraction(28, 28)).toBeCloseTo(1, 10);
  });

  it("chordOffsetForFraction inverts segmentFraction across the range", () => {
    for (const f of [0.04, 0.1, 0.25, 0.5, 0.585, 0.75, 0.9, 0.96]) {
      const d = chordOffsetForFraction(f, 28);
      expect(segmentFraction(d, 28)).toBeCloseTo(f, 6);
    }
  });

  it("offset sign follows the majority side and grows with imbalance", () => {
    expect(chordOffsetForFraction(0.5, 28)).toBeCloseTo(0, 6);
    expect(chordOffsetForFraction(0.75, 28)).toBeGreaterThan(0);
    expect(chordOffsetForFraction(0.25, 28)).toBeLessThan(0);
    expect(chordOffsetForFraction(0.96, 28)).toBeGreaterThan(chordOffsetForFraction(0.75, 28));
  });
});

describe("coinGeometry", () => {
  it("at 50/50 reproduces the logo divider (chord through center, bulge r/2)", () => {
    const g = coinGeometry(0.5);
    expect(g.d).toBeCloseTo(0, 6);
    expect(g.h).toBeCloseTo(28, 6);
    expect(g.bulge).toBe(14);
    expect(g.dividerPath).toContain("C 50.667 18 50.667 18 32 32");
    expect(g.orangePath).not.toBeNull();
  });

  it("one-sided fractions have no divider; full teal has no orange path", () => {
    expect(coinGeometry(1).orangePath).toBeNull();
    expect(coinGeometry(1).dividerPath).toBeNull();
    expect(coinGeometry(0).orangePath).not.toBeNull();
    expect(coinGeometry(0).dividerPath).toBeNull();
  });

  it("rim arc is the major arc exactly when teal is the minority", () => {
    expect(coinGeometry(0.25).orangePath).toContain("A 28 28 0 1 0");
    expect(coinGeometry(0.75).orangePath).toContain("A 28 28 0 0 0");
  });

  it("divider arcs stay inside the coin across the clamped range", () => {
    const r = 28;
    const cx = 32;
    const cy = 32;
    for (const f of [MIN_COIN_SLIVER, 0.1, 0.3, 0.5, 0.7, 0.9, 1 - MIN_COIN_SLIVER]) {
      const { d, h, bulge } = coinGeometry(f, r, cx, cy);
      // Sample both cubic divider halves; every point must be in-disc.
      // Control offset is 4/3 of the bulge (widest reach is 3/4 of it).
      const control = (4 / 3) * bulge;
      const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) =>
        (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3;
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        const topX = cubic(cx + d, cx + d + control, cx + d + control, cx + d, t);
        const topY = cubic(cy - h, cy - h / 2, cy - h / 2, cy, t);
        const botX = cubic(cx + d, cx + d - control, cx + d - control, cx + d, t);
        const botY = cubic(cy, cy + h / 2, cy + h / 2, cy + h, t);
        for (const [x, y] of [
          [topX, topY],
          [botX, botY],
        ]) {
          expect(Math.hypot(x - cx, y - cy)).toBeLessThanOrEqual(r + 1e-6);
        }
      }
    }
  });

  it("huge imbalance still renders the clamped sliver geometry", () => {
    const f = coinFraction(1000000, 100);
    expect(f).toBe(1 - MIN_COIN_SLIVER);
    const g = coinGeometry(f!);
    expect(g.orangePath).not.toBeNull();
    expect(g.bulge).toBeGreaterThan(0);
    expect(g.h).toBeGreaterThan(0);
  });
});

import {
  coinSlices,
  collapseSlices,
  donutSlicePath,
  miniCoinFraction,
  monthCoinDiameter,
  pairCoinFraction,
  segmentColor,
  slicePath,
} from "@/lib/split-coin";

describe("miniCoinFraction", () => {
  it("is null when settled", () => {
    expect(miniCoinFraction(0)).toBeNull();
  });

  it("tilts on an absolute log scale: each 10x step adds equal tilt (#308)", () => {
    expect(miniCoinFraction(1000)).toBeCloseTo(0.55, 2); // $10
    expect(miniCoinFraction(10000)).toBeCloseTo(0.67, 2); // $100
    expect(miniCoinFraction(100000)).toBeCloseTo(0.83, 2); // $1,000
    expect(miniCoinFraction(-10000)).toBeCloseTo(0.33, 2);
  });

  it("an outlier no longer flattens ordinary balances to 50/50 (#308)", () => {
    // Reported list: $12,345.67 full coin, but $152 / $65 / $32.15
    // must stay visibly separated instead of all rendering ~50/50.
    expect(miniCoinFraction(1234567)).toBe(1);
    expect(miniCoinFraction(-15200)).toBeCloseTo(0.3, 2);
    expect(miniCoinFraction(6500)).toBeCloseTo(0.65, 2);
    expect(miniCoinFraction(3215)).toBeCloseTo(0.6, 2);
    expect(miniCoinFraction(15200)! - miniCoinFraction(3215)!).toBeGreaterThan(0.08);
  });

  it("tiny balances barely tilt but keep their direction side", () => {
    const small = miniCoinFraction(100)!;
    expect(small).toBeGreaterThan(0.5);
    expect(small).toBeLessThan(0.51);
    expect(miniCoinFraction(-100)!).toBeLessThan(0.5);
  });
});

describe("pairCoinFraction", () => {
  it("uses gross expense coverage, dashboard convention", () => {
    expect(pairCoinFraction(30000, 10000, 20000)).toBe(0.75);
    expect(pairCoinFraction(10000, 30000, -20000)).toBe(0.25);
    // Coverage can be even while settlements leave a net; pill carries net.
    expect(pairCoinFraction(10000, 10000, 5000)).toBe(0.5);
  });

  it("falls back to net direction with no expense coverage", () => {
    expect(pairCoinFraction(0, 0, 5000)).toBe(1);
    expect(pairCoinFraction(0, 0, -5000)).toBe(0);
  });

  it("is null when settled with no history", () => {
    expect(pairCoinFraction(0, 0, 0)).toBeNull();
  });
});

describe("coinSlices", () => {
  it("slices sum to exactly one full turn, in order", () => {
    const slices = coinSlices([
      { id: "you", cents: 6400 },
      { id: "maya", cents: 6400 },
      { id: "arjun", cents: 3200 },
    ]);
    expect(slices.map((s) => s.fraction)).toEqual([0.4, 0.4, 0.2]);
    expect(slices[0].start).toBe(0);
    expect(slices[1].start).toBeCloseTo(0.4, 10);
    expect(slices[2].end).toBe(1);
  });

  it("drops zero and negative parts; empty input has no slices", () => {
    expect(coinSlices([])).toEqual([]);
    expect(coinSlices([{ id: "a", cents: 0 }])).toEqual([]);
    const slices = coinSlices([
      { id: "a", cents: 500 },
      { id: "b", cents: 0 },
      { id: "c", cents: -100 },
    ]);
    expect(slices).toHaveLength(1);
    expect(slices[0].fraction).toBe(1);
  });

  it("single participant is the full coin", () => {
    const [only] = coinSlices([{ id: "you", cents: 12345 }]);
    expect(only.start).toBe(0);
    expect(only.end).toBe(1);
  });
});

describe("collapseSlices", () => {
  it("passes parts through at or under the cap", () => {
    const parts = [
      { id: "Dining", cents: 300 },
      { id: "Travel", cents: 200 },
    ];
    expect(collapseSlices(parts, 4)).toEqual(parts);
  });

  it("merges the tail into Other beyond the cap", () => {
    const parts = [
      { id: "Dining", cents: 400 },
      { id: "Travel", cents: 300 },
      { id: "Groceries", cents: 200 },
      { id: "Fun", cents: 60 },
      { id: "Fees", cents: 40 },
    ];
    expect(collapseSlices(parts, 4)).toEqual([
      { id: "Dining", cents: 400 },
      { id: "Travel", cents: 300 },
      { id: "Groceries", cents: 200 },
      { id: "Other", cents: 100 },
    ]);
  });
});

describe("slicePath", () => {
  it("full turn is a circle path; half turn is a semicircle wedge", () => {
    expect(slicePath(0, 1)).toContain("A 28 28 0 1 0");
    const half = slicePath(0, 0.5);
    expect(half).toContain("M 32 32 L 32 4");
    expect(half).toContain("A 28 28 0 0 1 32 60");
  });

  it("majority slice uses the large arc", () => {
    expect(slicePath(0, 0.75)).toContain("A 28 28 0 1 1");
    expect(slicePath(0, 0.25)).toContain("A 28 28 0 0 1");
  });
});

describe("donutSlicePath (#153)", () => {
  it("full turn is a true annulus: outer circle plus reversed inner circle", () => {
    const ring = donutSlicePath(0, 1);
    expect(ring).toContain("A 28 28 0 1 0");
    expect(ring).toContain("A 17.5 17.5 0 1 1");
    expect(ring).not.toContain("M 32 32");
  });

  it("partial slice arcs out and back along the inner radius, never to center", () => {
    const quarter = donutSlicePath(0, 0.25);
    expect(quarter).toContain("M 32 4");
    expect(quarter).toContain("A 28 28 0 0 1 60 32");
    expect(quarter).toContain("L 49.5 32");
    expect(quarter).toContain("A 17.5 17.5 0 0 0 32 14.5");
    expect(quarter).not.toContain("32 32");
  });

  it("majority slice uses large arcs on both radii", () => {
    const majority = donutSlicePath(0, 0.75);
    expect(majority).toContain("A 28 28 0 1 1");
    expect(majority).toContain("A 17.5 17.5 0 1 0");
  });
});

describe("segmentColor", () => {
  it("viewer is always ink; others cycle the brand palette", () => {
    expect(segmentColor(0, true)).toEqual({ fill: "#2E2E2E", opacity: 1 });
    expect(segmentColor(0, false).fill).toBe("#1CC29F");
    expect(segmentColor(1, false).fill).toBe("#FF652F");
    expect(segmentColor(2, false).fill).toBe("#9CA3AF");
    expect(segmentColor(3, false).fill).toBe("#2E2E2E");
  });

  it("beyond four others, the cycle repeats at lower opacity", () => {
    expect(segmentColor(4, false)).toEqual({ fill: "#1CC29F", opacity: 0.55 });
    expect(segmentColor(8, false)).toEqual({ fill: "#1CC29F", opacity: 0.3 });
  });
});

describe("monthCoinDiameter", () => {
  it("zero month is the floor coin; biggest month is full size", () => {
    expect(monthCoinDiameter(0, 50000)).toBe(20);
    expect(monthCoinDiameter(50000, 50000)).toBe(56);
    expect(monthCoinDiameter(100, 0)).toBe(20);
  });

  it("area is proportional: quarter of the money, half the growth", () => {
    expect(monthCoinDiameter(12500, 50000)).toBe(20 + 36 * 0.5);
  });
});
