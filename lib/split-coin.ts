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

// ---------------------------------------------------------------------
// Theme extensions: mini coins (friends / group members), the pair
// coin (friend page), segmented coins (add expense, insights
// categories) and month coins (insights trend). Same geometry, same
// two direction colors; exact numbers always also appear as text.

/**
 * Teal fraction for a mini coin showing ONE signed balance (#308).
 * Tilt is absolute and logarithmic: each 10x step in |net| adds equal
 * tilt (about $10 -> 55/45, $100 -> 67/33, $1,000 -> 83/17, full
 * coin near $10,000), so one outlier balance cannot flatten every
 * sibling to 50/50 and the same balance tilts the same on every page.
 * Null when settled (render the gray coin). Direction is never
 * color-only — rows also carry signed amounts and words, which carry
 * the exact truth the coin only ranks.
 */
export function miniCoinFraction(netCents: number): number | null {
  if (netCents === 0) return null;
  const intensity = Math.min(1, Math.log10(1 + Math.abs(netCents) / 1000) / 3);
  return 0.5 + (netCents > 0 ? 0.5 : -0.5) * intensity;
}

/**
 * Teal fraction for the friend-page pair coin. Same convention as the
 * dashboard coin, applied to the pair's gross expense coverage:
 * teal = what you covered for them (their shares on expenses you
 * paid), orange = what they covered for you (your shares on expenses
 * they paid). Settlements are excluded — they repay coverage rather
 * than create it — and the center pill carries the exact net. With no
 * expense coverage either way, falls back to the net's direction;
 * fully settled with no history is the gray coin.
 */
export function pairCoinFraction(
  coveredForThemCents: number,
  coveredForMeCents: number,
  netCents: number,
): number | null {
  const byCoverage = coinFraction(coveredForThemCents, coveredForMeCents);
  if (byCoverage !== null) return byCoverage;
  if (netCents > 0) return 1;
  if (netCents < 0) return 0;
  return null;
}

export interface CoinSlice {
  id: string;
  cents: number;
  /** Share of the whole coin, 0..1. Slices sum to exactly 1. */
  fraction: number;
  /** Start/end as fractions of a full turn, clockwise from 12 o'clock. */
  start: number;
  end: number;
}

/**
 * Segmented-coin slices from parts (participant shares, category
 * totals). Zero/negative parts are dropped; the last slice ends at
 * exactly 1 so rounding never leaves a gap. Empty input -> no slices
 * (render the gray coin).
 */
export function coinSlices(parts: { id: string; cents: number }[]): CoinSlice[] {
  const positive = parts.filter((p) => p.cents > 0);
  const total = positive.reduce((sum, p) => sum + p.cents, 0);
  if (total <= 0) return [];
  let cursor = 0;
  return positive.map((p, i) => {
    const fraction = p.cents / total;
    const start = cursor;
    cursor = i === positive.length - 1 ? 1 : cursor + fraction;
    return { id: p.id, cents: p.cents, fraction, start, end: cursor };
  });
}

/**
 * Collapse ranked parts to at most `maxSlices` slices: the top
 * maxSlices-1 keep their identity, the rest merge into one trailing
 * "Other" slice. Parts at or under the cap pass through unchanged.
 */
export function collapseSlices(
  parts: { id: string; cents: number }[],
  maxSlices: number,
): { id: string; cents: number }[] {
  const positive = parts.filter((p) => p.cents > 0);
  if (positive.length <= maxSlices) return positive;
  const head = positive.slice(0, maxSlices - 1);
  const otherCents = positive.slice(maxSlices - 1).reduce((sum, p) => sum + p.cents, 0);
  return [...head, { id: "Other", cents: otherCents }];
}

/** Wedge path for one slice (fractions of a turn, clockwise from top). */
export function slicePath(start: number, end: number, r = 28, cx = 32, cy = 32): string {
  const point = (turn: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${fmt(cx + r * Math.cos(angle))} ${fmt(cy + r * Math.sin(angle))}`;
  };
  if (end - start >= 1) {
    // Full coin: one circle as a path so callers render uniformly.
    return `M ${fmt(cx - r)} ${fmt(cy)} A ${r} ${r} 0 1 0 ${fmt(cx + r)} ${fmt(cy)} A ${r} ${r} 0 1 0 ${fmt(cx - r)} ${fmt(cy)} Z`;
  }
  const largeArc = end - start > 0.5 ? 1 : 0;
  return `M ${fmt(cx)} ${fmt(cy)} L ${point(start)} A ${r} ${r} 0 ${largeArc} 1 ${point(end)} Z`;
}

/**
 * Annulus (donut ring) path for one slice: outer arc clockwise, inner
 * arc back counterclockwise, so the center stays a real hole (#153).
 * A full turn is a true ring (outer circle + reversed inner circle);
 * render with fill-rule evenodd so the hole stays empty.
 */
export function donutSlicePath(
  start: number,
  end: number,
  outerR = 28,
  innerR = 17.5,
  cx = 32,
  cy = 32,
): string {
  const point = (turn: number, r: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${fmt(cx + r * Math.cos(angle))} ${fmt(cy + r * Math.sin(angle))}`;
  };
  if (end - start >= 1) {
    return [
      `M ${fmt(cx - outerR)} ${fmt(cy)} A ${outerR} ${outerR} 0 1 0 ${fmt(cx + outerR)} ${fmt(cy)} A ${outerR} ${outerR} 0 1 0 ${fmt(cx - outerR)} ${fmt(cy)} Z`,
      `M ${fmt(cx - innerR)} ${fmt(cy)} A ${innerR} ${innerR} 0 1 1 ${fmt(cx + innerR)} ${fmt(cy)} A ${innerR} ${innerR} 0 1 1 ${fmt(cx - innerR)} ${fmt(cy)} Z`,
    ].join(" ");
  }
  const largeArc = end - start > 0.5 ? 1 : 0;
  return [
    `M ${point(start, outerR)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${point(end, outerR)}`,
    `L ${point(end, innerR)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${point(start, innerR)}`,
    "Z",
  ].join(" ");
}

export interface SegmentColor {
  fill: string;
  opacity: number;
}

const SEGMENT_BASE = ["#1CC29F", "#FF652F", "#9CA3AF", "#2E2E2E"];

/**
 * Segment colors from the brand palette only. The viewer is always
 * ink; everyone else cycles teal -> orange -> gray -> ink, then the
 * same cycle at lower opacity, so any participant count stays inside
 * the palette. Legend chips use the same color + opacity.
 */
export function segmentColor(otherIndex: number, isMe: boolean): SegmentColor {
  if (isMe) return { fill: "#2E2E2E", opacity: 1 };
  const cycle = Math.floor(otherIndex / SEGMENT_BASE.length);
  const opacity = cycle === 0 ? 1 : cycle === 1 ? 0.55 : 0.3;
  return { fill: SEGMENT_BASE[otherIndex % SEGMENT_BASE.length], opacity };
}

/**
 * Neutral category colors for Insights (#114): teal and orange mean
 * owed/owe everywhere else in the app, so neutral spending data must
 * not borrow them. Named categories take stepped ink/gray shades by
 * rank; the Other aggregate is always mid-gray. No new hues — the
 * palette stays teal/orange/ink/grays, and the settled/zero gray
 * (#D4D4D4) is never a category slice.
 */
export const NEUTRAL_CATEGORY_COLORS = ["#2E2E2E", "#737373", "#C4C4C4"];
export const OTHER_CATEGORY_COLOR = "#9CA3AF";

export function neutralCategoryColor(namedRank: number, isOther: boolean): string {
  if (isOther) return OTHER_CATEGORY_COLOR;
  return NEUTRAL_CATEGORY_COLORS[Math.min(Math.max(namedRank, 0), NEUTRAL_CATEGORY_COLORS.length - 1)];
}

/**
 * Month-coin diameter: area proportional to the month's total
 * (diameter grows with the square root), floored so a zero month is
 * still a visible hollow coin. Exact amounts are labeled in text.
 */
export function monthCoinDiameter(
  cents: number,
  maxCents: number,
  minDiameter = 20,
  maxDiameter = 56,
): number {
  if (cents <= 0 || maxCents <= 0) return minDiameter;
  const ratio = Math.min(1, cents / maxCents);
  return minDiameter + (maxDiameter - minDiameter) * Math.sqrt(ratio);
}

/**
 * Categorical palette for Insights (#124): color follows the category
 * NAME, never its rank, so Groceries is the same color in every period
 * and filter. Rich violet/teal/amber/orange-family hues per the
 * owner-approved redesign, but never the exact direction colors
 * (#1CC29F owed / #FF652F owe) — those keep their balance meaning on
 * balance surfaces, and Insights labels every slice with amount and
 * percent so color is never the only carrier. The Other aggregate
 * stays mid-gray (OTHER_CATEGORY_COLOR).
 */
export const CATEGORY_COLORS: Record<string, string> = {
  General: "#64748B",
  "Food & drink": "#E11D48",
  Groceries: "#4D7C0F",
  "Dining out": "#C2410C",
  Coffee: "#92400E",
  Alcohol: "#BE185D",
  Home: "#2563EB",
  Rent: "#4F46E5",
  Utilities: "#0E7490",
  Transportation: "#0F766E",
  Car: "#334155",
  "Taxi & rideshare": "#A16207",
  Flights: "#0369A1",
  Travel: "#7C3AED",
  Hotel: "#A21CAF",
  Entertainment: "#B45309",
  Movies: "#6D28D9",
  Games: "#047857",
  "Sports & outdoors": "#15803D",
  Shopping: "#C026D3",
  Clothing: "#DB2777",
  Health: "#0D9488",
  Education: "#1D4ED8",
  Work: "#475569",
  Pets: "#9A3412",
  Gifts: "#DC2626",
  Subscriptions: "#8B5CF6",
  Other: OTHER_CATEGORY_COLOR,
};

const CATEGORY_FALLBACK = [
  "#7C3AED", "#0369A1", "#B45309", "#BE185D",
  "#0F766E", "#4D7C0F", "#C2410C", "#1D4ED8",
];

/** Stable color for a category name (deterministic for free-text). */
export function categoryColor(name: string): string {
  const known = CATEGORY_COLORS[name];
  if (known) return known;
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return CATEGORY_FALLBACK[hash % CATEGORY_FALLBACK.length];
}
