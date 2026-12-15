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
