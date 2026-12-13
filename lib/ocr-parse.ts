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

export interface ParsedReceipt {
  items: OcrSuggestion[];
  /** The bill's total as printed, when a total line was found. */
  totalInCents: number | null;
  /** Best guess at the merchant name (first plausible header line). */
  merchant: string | null;
  /** Receipt date as yyyy-mm-dd, when a plausible date was found. */
  date: string | null;
}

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
  const cents = priceToCents(m[3], Boolean(m[1]));
  if (cents === null) return null;
  return { cents, negative: Boolean(m[2] || m[4]), start: m.index };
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

export function parseReceiptText(text: string): ParsedReceipt {
  const lines = text.split(/\r?\n/);
  const items: OcrSuggestion[] = [];
  let strongTotal: number | null = null;
  let plainTotal: number | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length < 4) continue;
    const price = matchPriceAtEnd(line);
    if (!price) continue;
    const isStrongTotal = STRONG_TOTAL_LINE.test(line);
    const isTotal = isStrongTotal || (TOTAL_LINE.test(line) && !/sub|zwischen/i.test(line));
    if (isTotal && !/\b(cash|change|tendered)\b/i.test(line)) {
      // Prefer the largest total-looking line within each class; an
      // explicit "amount due / grand total / gesamt" beats plain TOTAL.
      if (isStrongTotal) {
        if (strongTotal === null || price.cents > strongTotal) strongTotal = price.cents;
      } else if (plainTotal === null || price.cents > plainTotal) {
        plainTotal = price.cents;
      }
      continue;
    }
    if (SKIP_LINE.test(line)) continue;
    if (price.negative) continue; // discounts/credits are not items
    const description = cleanDescription(line.slice(0, price.start));
    if (description.replace(/[^a-zA-ZÀ-ÿ]/g, "").length < 2) continue;
    items.push({ description: description.slice(0, 100), amountInCents: price.cents });
    if (items.length >= 60) break;
  }
  return {
    items,
    totalInCents: strongTotal ?? plainTotal,
    merchant: extractMerchant(lines),
    date: extractDate(text),
  };
}
