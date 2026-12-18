// Coin center-pill sizing (#181): the exact amount stays in the pill —
// never abbreviated, currency and cents intact — so the type steps down
// deterministically as the formatted string grows, instead of wrapping
// at the space after the currency code or swallowing the coin. Pure
// string-length math (no DOM measurement): tabular digits are the widest
// common glyphs, so the per-character factors below are deliberately
// conservative for the system sans stack. Verified bound: amounts up to
// 123,456.78 (either sign) fit every coin; beyond that the floor keeps
// the text readable and the pill may exceed the target share rather
// than truncating money.

const CHAR_EM: Record<string, number> = {
  " ": 0.3,
  ",": 0.3,
  ".": 0.3,
  "+": 0.6,
  "-": 0.6,
  "−": 0.6,
  // Currency symbols (#184): conservative widths, ₹ especially —
  // it often renders from a fallback font wider than the digits.
  "$": 0.62,
  "€": 0.68,
  "£": 0.62,
  "₹": 0.74,
};

/** Estimated rendered width of `text` in ems at bold tabular numerals. */
export function coinTextEmWidth(text: string): number {
  let em = 0;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") em += 0.62;
    else if (ch >= "A" && ch <= "Z") em += 0.75;
    else if (ch >= "a" && ch <= "z") em += 0.58;
    else em += CHAR_EM[ch] ?? 0.62;
  }
  return em;
}

/**
 * Font size (px) for a coin-center amount: `maxFontPx` for ordinary
 * amounts, stepping down in half-pixel tiers so the pill (text plus
 * `paddingXPx` total horizontal padding) stays within 88% of the coin
 * diameter — teal/orange remains visible on both sides. Floor 10px.
 */
export function coinPillFontSize(
  text: string,
  coinSizePx: number,
  maxFontPx: number,
  paddingXPx = 20,
): number {
  const budgetPx = coinSizePx * 0.88 - paddingXPx;
  const fitPx = budgetPx / Math.max(coinTextEmWidth(text), 0.01);
  const tiered = Math.floor(Math.min(maxFontPx, fitPx) * 2) / 2;
  return Math.max(10, tiered);
}
