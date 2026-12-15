// Split Coin proportion math — pure, integer cents in, SVG geometry out.
//
// The coin is the logo (app/icon.svg) made proportional: a disc split by
// an S-curve into teal (owed to the viewer, left) and orange (viewer
// owes, right) with a white gap along the curve. The teal area fraction
// is owed / (owed + owe).
//
// Geometry: the S-curve divider runs between the two points where the
// vertical chord x = cx + d meets the coin, passing through (cx + d, cy)
// as two cubic curves bulging right then left — at d = 0 the bulge is
// r/2, matching the logo's divider. The bottom half is the top half
// rotated 180 degrees about the center point, so the bulge areas cancel
// and the teal area is exactly the circular segment left of the chord.
// That gives a closed form for fraction(d), inverted by bisection to
// place the chord for any target fraction. Cubics (not arcs) because
// their end tangents point inside the coin at every chord offset; the
// bulge shrinks as |d| grows so the curve never leaves the disc.

/** Smallest visible share while both sides are nonzero. A $1 balance
 *  next to $10,000 would otherwise vanish; the legend and rows always
 *  carry the exact numbers, so the coin may round the sliver up. */
export const MIN_COIN_SLIVER = 0.04;

/**
 * Teal (owed-to-you) area fraction for the coin, or null when there are
 * no balances at all (render the neutral settled coin). One-sided
 * balances are a full coin of that color; mixed balances clamp to
 * [MIN_COIN_SLIVER, 1 - MIN_COIN_SLIVER] so neither side disappears.
 */
export function coinFraction(owedCents: number, oweCents: number): number | null {
  const owed = Math.max(0, owedCents);
  const owe = Math.max(0, oweCents);
  if (owed === 0 && owe === 0) return null;
  if (owe === 0) return 1;
  if (owed === 0) return 0;
  const raw = owed / (owed + owe);
  return Math.min(1 - MIN_COIN_SLIVER, Math.max(MIN_COIN_SLIVER, raw));
}

/** Area fraction of a disc left of the vertical chord at offset d. */
export function segmentFraction(d: number, r: number): number {
  const clamped = Math.min(r, Math.max(-r, d));
  const area = r * r * Math.acos(-clamped / r) + clamped * Math.sqrt(r * r - clamped * clamped);
  return area / (Math.PI * r * r);
}

/** Chord offset d (from center) whose left segment is `fraction` of the disc. */
export function chordOffsetForFraction(fraction: number, r: number): number {
  const target = Math.min(1, Math.max(0, fraction));
  let lo = -r;
  let hi = r;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (segmentFraction(mid, r) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface CoinGeometry {
  /** Chord offset from center; positive = teal majority. */
  d: number;
  /** Half the chord length: divider endpoints are (cx + d, cy ± h). */
  h: number;
  /** S-curve bulge width: widest horizontal reach of each divider half. */
  bulge: number;
  /** Orange (right) region path, or null when the coin is fully teal. */
  orangePath: string | null;
  /** S-curve divider path, stroked white for the gap. Null when one-sided. */
  dividerPath: string | null;
}

const fmt = (n: number) => Math.round(n * 1000) / 1000;

/**
 * SVG paths for a coin of radius r centered at (cx, cy) whose teal area
 * is `fraction` of the disc. Teal is the base circle; orange is drawn
 * over it, then the divider is stroked white — same layering as the logo.
 */
export function coinGeometry(fraction: number, r = 28, cx = 32, cy = 32): CoinGeometry {
  const f = Math.min(1, Math.max(0, fraction));
  if (f >= 1) return { d: r, h: 0, bulge: 0, orangePath: null, dividerPath: null };
  if (f <= 0) {
    // Fully orange: one circle as a path so callers render uniformly.
    const orangePath = `M ${fmt(cx - r)} ${fmt(cy)} A ${r} ${r} 0 1 0 ${fmt(cx + r)} ${fmt(cy)} A ${r} ${r} 0 1 0 ${fmt(cx - r)} ${fmt(cy)} Z`;
    return { d: -r, h: 0, bulge: 0, orangePath, dividerPath: null };
  }
  const rawD = chordOffsetForFraction(f, r);
  const d = Math.abs(rawD) < 0.001 ? 0 : rawD;
  const h = Math.sqrt(Math.max(0, r * r - d * d));
  // Cubic control offset; the curve's widest bulge is 3/4 of it, which
  // is r/2 at d = 0 (the logo) and shrinks toward the rim.
  const control = (2 * r / 3) * (1 - Math.abs(d) / r);
  const bulge = (3 / 4) * control;
  const x = cx + d;
  const top = `${fmt(x)} ${fmt(cy - h)}`;
  const mid = `${fmt(x)} ${fmt(cy)}`;
  const bottom = `${fmt(x)} ${fmt(cy + h)}`;
  // Divider top -> center bulges right, center -> bottom bulges left:
  // the logo's S, shifted with the chord.
  const dividerPath =
    `M ${top} C ${fmt(x + control)} ${fmt(cy - h / 2)} ${fmt(x + control)} ${fmt(cy - h / 2)} ${mid}` +
    ` C ${fmt(x - control)} ${fmt(cy + h / 2)} ${fmt(x - control)} ${fmt(cy + h / 2)} ${bottom}`;
  // Orange region: divider down, then the coin's right rim back up.
  // The rim arc is the major arc exactly when teal is the minority.
  const largeArc = d < 0 ? 1 : 0;
  const orangePath = `${dividerPath} A ${r} ${r} 0 ${largeArc} 0 ${top} Z`;
  return { d, h, bulge, orangePath, dividerPath };
}
