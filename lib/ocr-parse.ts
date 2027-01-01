// Receipt OCR text -> item suggestions. Pure and deliberately conservative:
// a line becomes an item only when it ends in a price and doesn't look like
// a bill footer (total/tax/tip/payment lines are captured separately or
// skipped). Everything the parser produces is a SUGGESTION — the UI makes
// the user review and edit before anything is saved, because OCR misreads
// happen and money amounts must be right.
//
// Robustness notes (from live owner testing on basic downloaded receipts):
// thousands separators (1,234.56 / 1.234,56), whole-dollar prices with a
// currency symbol ($12), OCR digit confusions inside price tokens
// (3O.92, 5.5O, l2.99), discount/savings lines, spaced "SUB TOTAL",
// grocery tax-flag suffixes (12.99 A), quantity-at-unit-price prefixes
// (3 @ $4.50 Tacos), and non-English total/subtotal/tax words
// (GESAMT, Zwischensumme, MwSt, importe total, à payer, ...).

export interface OcrSuggestion {
  description: string;
  amountInCents: number;
}

export interface OcrCharge {
  kind: "tax" | "tip" | "fee" | "discount";
  label: string;
  /** Signed: discounts negative, the rest positive. */
  amountInCents: number;
  source: "ocr";
}

export interface ParsedReceipt {
  items: OcrSuggestion[];
  /** The bill's total as printed, when a total line was found. */
  totalInCents: number | null;
  /** Best guess at the merchant name (first plausible header line). */
  merchant: string | null;
  /** Receipt date as yyyy-mm-dd, when a plausible date was found. */
  date: string | null;
  // #360 bill composition. Footer lines are classified, not skipped:
  // auto-gratuity/service charge is a fee, a handwritten tip is tip,
  // and a suggested-tip table is never read as tip.
  subtotalInCents?: number | null;
  taxInCents?: number | null;
  tipInCents?: number | null;
  fees?: { label: string; amountInCents: number }[];
  discounts?: { label: string; amountInCents: number }[];
  /** Tax/fees/discounts/tip as charge lines, ready for the form. */
  charges?: OcrCharge[];
  /** Few/no items plus tip/total, a signature line, or a card line:
   *  this looks like the signed card slip, not the itemized bill.
   *  Card digits themselves are never returned or stored. */
  isSignedSlip?: boolean;
  hasSignatureLine?: boolean;
  hasCardLine?: boolean;
}

export const EMPTY_PARSED_RECEIPT: ParsedReceipt = {
  items: [], totalInCents: null, merchant: null, date: null,
  subtotalInCents: null, taxInCents: null, tipInCents: null,
  fees: [], discounts: [], charges: [],
  isSignedSlip: false, hasSignatureLine: false, hasCardLine: false,
};

// Footer/payment lines that are never items.
const SKIP_LINE = /\b(subtotal|sub-total|sub total|zwischensumme|sous-total|subtotale|subtotaal|tax(?:es)?|vat|mwst|tva|iva|btw|steuer|tip|gratuity|service charge|change|cash|visa|mastercard|amex|discover|debit|credit|tendered|thank|welcome|please come|server|table|guests?|order|phone|tel|www|http|invoice|receipt|copy|balance forward|discount|savings|coupon|promo|loyalty|points|reward)\b/i;
// Explicit "pay this" totals beat a plain TOTAL when both appear.
const STRONG_TOTAL_LINE = /\b(grand total|total due|amount due|balance due|total to pay|gesamtbetrag|gesamt|importe total|total ttc|à payer|a payer|te betalen|totaal|totale|suma total)\b/i;
const TOTAL_LINE = /\b(total|summe|suma)\b/i;
// A price token at the very end of the line. Digit positions may contain
// OCR confusables (O/o for 0, l/I/| for 1, S for 5). Grouping separators
// and either decimal mark are allowed; a trailing tax-flag letter or
// asterisk (grocery receipts) and a trailing minus are tolerated.
const DIGIT = "[0-9OolIS|]";
const PRICE_AT_END = new RegExp(
  `([$€£])?\\s*(-)?\\s*(${DIGIT}{1,3}(?:[.,\\s]${DIGIT}{3})*(?:[.,]\\s?${DIGIT}{2})|${DIGIT}+[.,]\\s?${DIGIT}{2}|${DIGIT}+)\\s*(-)?\\s*(?:[A-Za-z*])?\\s*$`,
);
// Header lines that are clearly not a merchant name: addresses, contact
// details, register/tax ids, dates, times, pure numbers.
const NOT_MERCHANT = /\b(street|st\.|avenue|ave\.|road|rd\.|boulevard|blvd|drive|dr\.|lane|ln\.|suite|ste\.|floor|zip|tel|phone|fax|www|http|@|tax id|vat|ein|register|reg\.|cashier|terminal|invoice|receipt|order|table|server|guest)\b/i;

function normalizeDigits(token: string): string {
  return token
    .replace(/[Oo]/g, "0")
    .replace(/[lI|]/g, "1")
    .replace(/S/g, "5");
}

/** Price token -> cents, or null when it isn't really a price. Handles
 *  1,234.56 / 1.234,56 / 12,99 / 12.99 / $12 (whole dollars need the
 *  currency symbol so quantities and years don't become prices). */
function priceToCents(token: string, hasCurrency: boolean): number | null {
  const t = normalizeDigits(token).replace(/\s/g, "");
  const hasDot = t.includes(".");
  const hasComma = t.includes(",");
  let normalized: string;
  if (hasDot && hasComma) {
    // Last separator is the decimal mark; the other groups thousands.
    normalized = t.lastIndexOf(".") > t.lastIndexOf(",")
      ? t.replace(/,/g, "")
      : t.replace(/\./g, "").replace(",", ".");
  } else if (hasComma) {
    const parts = t.split(",");
    normalized = parts.length === 2 && parts[1].length === 2
      ? `${parts[0]}.${parts[1]}`
      : t.replace(/,/g, "");
  } else if (hasDot) {
    const parts = t.split(".");
    normalized = parts.length === 2 && parts[1].length === 2
      ? t
      : t.replace(/\./g, "");
  } else {
    if (!hasCurrency) return null; // bare integer: quantity/year, not a price
    normalized = t;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value > 999999) return null;
  return Math.round(value * 100);
}

interface PriceMatch {
  cents: number;
  negative: boolean;
  /** Index where the price token starts (for description cleanup). */
  start: number;
}

function matchPriceAtEnd(line: string): PriceMatch | null {
  const m = line.match(PRICE_AT_END);
  if (!m || m.index === undefined) return null;
  let token = m[3];
  let start = m.index;
  // A trailing label letter that looks like a digit ("Subtota[l]
  // 100.00", "Tota[l] 118.00") must not merge into the price through
  // the space-grouping branch: "l 100.00" is 100.00, not 1100.00.
  const spaced = token.match(/^[A-Za-z]\s+(.+)$/);
  if (spaced) {
    token = spaced[1];
    start += m[3].length - token.length;
  }
  const cents = priceToCents(token, Boolean(m[1]));
  if (cents === null) return null;
  return { cents, negative: Boolean(m[2] || m[4]), start };
}

function cleanDescription(raw: string): string {
  let d = raw
    .replace(/^\s*\d+\s*[@x×]\s*[$€£]?\s*[\d.,]+\s+/i, "") // "3 @ $4.50 Tacos" / "2 x 4.50 Tacos"
    .replace(/^\s*\d+\s*[x×]\s*/i, "") // leading "2 x " quantity
    .replace(/^\s*\d+\s+/, "") // leading bare quantity "2 "
    .replace(/[.\-_#*~:;]+$/g, "") // trailing leaders/separators
    .replace(/\s{2,}/g, " ")
    .trim();
  return d;
}

/** Merchant = first header line that reads like a business name: mostly
 *  letters, no price, no address/contact markers, near the top. */
function extractMerchant(lines: string[]): string | null {
  for (const rawLine of lines.slice(0, 6)) {
    const line = rawLine.trim().replace(/\s{2,}/g, " ");
    if (line.length < 3 || line.length > 60) continue;
    if (matchPriceAtEnd(line) || TOTAL_LINE.test(line) || STRONG_TOTAL_LINE.test(line) || SKIP_LINE.test(line) || NOT_MERCHANT.test(line)) continue;
    const letters = (line.match(/[a-zA-ZÀ-ÿ]/g) ?? []).length;
    if (letters < 3 || letters / line.length < 0.55) continue;
    if (/\d{3,}/.test(line)) continue; // phone/zip/register numbers
    const merchant = line
      .replace(/^[^a-zA-ZÀ-ÿ]+/, "") // leading OCR garbage / logo marks
      .replace(/[.\-_#*~:;]+$/g, "")
      .trim();
    if (merchant.length >= 3) return merchant.slice(0, 100);
  }
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  // A receipt can't be from the future (allow one day of timezone slack).
  if (d.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
  return d.toISOString().slice(0, 10);
}

/** First plausible receipt date in the text, as yyyy-mm-dd. Handles
 *  yyyy-mm-dd, mm/dd/yyyy (and 2-digit years), dd.mm.yyyy (dot form is
 *  European), and "12 Dec 2026" / "Dec 12, 2026" forms. A first
 *  component over 12 forces day-first reading either way. */
function extractDate(text: string): string | null {
  let m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const iso = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  m = text.match(/\b(\d{1,2})([/.])(\d{1,2})\2(20\d{2}|\d{2})\b/);
  if (m) {
    const year = m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
    const first = Number(m[1]);
    const second = Number(m[3]);
    // Slash dates read US mm/dd; dot dates read European dd.mm. A first
    // component that can't be a month forces day-first.
    const dayFirst = m[2] === "." || first > 12;
    const iso = dayFirst ? toIsoDate(year, second, first) : toIsoDate(year, first, second);
    if (iso) return iso;
    const swapped = dayFirst ? toIsoDate(year, first, second) : toIsoDate(year, second, first);
    if (swapped) return swapped;
  }
  m = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?,?\s+(20\d{2})\b/i);
  if (m) {
    const iso = toIsoDate(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
    if (iso) return iso;
  }
  m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
  if (m) {
    const iso = toIsoDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]));
    if (iso) return iso;
  }
  return null;
}

const SUBTOTAL_LINE = /\b(subtotal|sub-total|sub total|zwischensumme|sous-total|subtotale|subtotaal)\b/i;
// Accented letters are non-word characters to JS regex, so plain \b
// would find "hst" inside a breakfast item name. Bound the tax words
// with explicit letter lookarounds instead.
const TAX_LINE = /(?<![A-Za-zÀ-ÿ])(sales tax|tax(?:es)?|vat|mwst|tva|iva|btw|steuer|gst|hst|pst)(?![A-Za-zÀ-ÿ])/i;
const SERVICE_LINE = /\b(auto[- ]?gratuity|service charge|service fee|gratuity included)\b/i;
const TIP_LINE = /\b(additional tip|tip|gratuity)\b/i;
const FEE_LINE = /\b(delivery fee|convenience fee|processing fee|surcharge|bottle deposit|booking fee|platform fee|fee)\b/i;
const DISCOUNT_LINE = /\b(discount|coupon|promo(?:tion)?|savings|member savings|loyalty discount|rebate|credit)\b/i;
const SUGGESTED_TIP_LINE = /suggested|tip guide|gratuity guide/i;
const PERCENT_ONLY_LINE = /^\D*\d+(?:\.\d+)?\s*%/;
const AMOUNT_LINE = /^\s*(amount|amt)\b/i;
const SIGNATURE_LINE = /signature|sign here|x{3,}\s*$/i;
const CARD_LINE = /\b(visa|mastercard|amex|american express|discover|debit card|credit card)\b|\*{2,}\s*\d{4}/i;

export function parseReceiptText(text: string): ParsedReceipt {
  const lines = text.split(/\r?\n/);
  const items: OcrSuggestion[] = [];
  let strongTotal: number | null = null;
  let plainTotal: number | null = null;
  let subtotalInCents: number | null = null;
  let taxInCents: number | null = null;
  let tipInCents: number | null = null;
  const fees: { label: string; amountInCents: number }[] = [];
  const discounts: { label: string; amountInCents: number }[] = [];
  let inSuggestedTable = false;
  const hasSignatureLine = lines.some((l) => SIGNATURE_LINE.test(l));
  const hasCardLine = lines.some((l) => CARD_LINE.test(l));

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length < 4) continue;
    // A suggested-tip table ("Suggested tip 15% $12.00 / 18% $14.40")
    // is guidance, never the tip the payer left. Once its header is
    // seen, bare percent rows stay skipped until a real footer line.
    if (SUGGESTED_TIP_LINE.test(line)) { inSuggestedTable = true; continue; }
    const price = matchPriceAtEnd(line);
    if (!price) continue;
    if (inSuggestedTable && PERCENT_ONLY_LINE.test(line) && !TOTAL_LINE.test(line)) continue;
    if (/%/.test(line) && TIP_LINE.test(line) && !/additional tip/i.test(line)) continue;

    const isStrongTotal = STRONG_TOTAL_LINE.test(line);
    const isTotal = isStrongTotal || (TOTAL_LINE.test(line) && !/sub|zwischen/i.test(line));
    if (isTotal && !/\b(cash|change|tendered)\b/i.test(line) && !TIP_LINE.test(line)) {
      inSuggestedTable = false;
      // Prefer the largest total-looking line within each class; an
      // explicit "amount due / grand total / gesamt" beats plain TOTAL.
      if (isStrongTotal) {
        if (strongTotal === null || price.cents > strongTotal) strongTotal = price.cents;
      } else if (plainTotal === null || price.cents > plainTotal) {
        plainTotal = price.cents;
      }
      continue;
    }
    if (SUBTOTAL_LINE.test(line) || AMOUNT_LINE.test(line)) {
      if (subtotalInCents === null) subtotalInCents = price.cents;
      continue;
    }
    if (SERVICE_LINE.test(line)) {
      // Auto-gratuity is a fee the house added, not a tip the payer
      // chose — keeping them apart is what prevents double tipping.
      const label = /auto/i.test(line) ? "Auto-gratuity" : "Service charge";
      if (!fees.some((f) => f.label === label && f.amountInCents === price.cents)) {
        fees.push({ label, amountInCents: price.cents });
      }
      continue;
    }
    if (TAX_LINE.test(line) && !/tax id|vat id/i.test(line)) {
      taxInCents = (taxInCents ?? 0) + price.cents;
      continue;
    }
    if (TIP_LINE.test(line)) {
      // Last tip line wins: a slip may print a blank "Tip ___" the
      // OCR misreads before the handwritten amount below it.
      tipInCents = price.cents;
      continue;
    }
    if (DISCOUNT_LINE.test(line)) {
      const label = cleanDescription(line.slice(0, price.start)) || "Discount";
      discounts.push({ label: label.slice(0, 60), amountInCents: -price.cents });
      continue;
    }
    if (FEE_LINE.test(line)) {
      const label = cleanDescription(line.slice(0, price.start)) || "Fee";
      fees.push({ label: label.slice(0, 60), amountInCents: price.cents });
      continue;
    }
    if (SKIP_LINE.test(line)) continue;
    if (price.negative) continue; // credits are not items
    const description = cleanDescription(line.slice(0, price.start));
    if (description.replace(/[^a-zA-ZÀ-ÿ]/g, "").length < 2) continue;
    items.push({ description: description.slice(0, 100), amountInCents: price.cents });
    if (items.length >= 60) break;
  }

  const totalInCents = strongTotal ?? plainTotal;
  const charges: OcrCharge[] = [];
  if (taxInCents !== null && taxInCents > 0) charges.push({ kind: "tax", label: "Tax", amountInCents: taxInCents, source: "ocr" });
  for (const fee of fees) charges.push({ kind: "fee", label: fee.label, amountInCents: fee.amountInCents, source: "ocr" });
  for (const d of discounts) charges.push({ kind: "discount", label: d.label, amountInCents: d.amountInCents, source: "ocr" });
  if (tipInCents !== null && tipInCents > 0) charges.push({ kind: "tip", label: "Tip", amountInCents: tipInCents, source: "ocr" });

  const isSignedSlip =
    totalInCents !== null &&
    ((tipInCents !== null && items.length <= 2) ||
      (hasSignatureLine && items.length <= 2) ||
      (hasCardLine && tipInCents !== null && items.length === 0));

  return {
    items,
    totalInCents,
    merchant: extractMerchant(lines),
    date: extractDate(text),
    subtotalInCents,
    taxInCents,
    tipInCents,
    fees,
    discounts,
    charges,
    isSignedSlip,
    hasSignatureLine,
    hasCardLine,
  };
}
