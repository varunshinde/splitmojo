// Receipt OCR text -> item suggestions. Pure and deliberately conservative:
// a line becomes an item only when it ends in a price and doesn't look like
// a bill footer (total/tax/tip/payment lines are captured separately or
// skipped). Everything the parser produces is a SUGGESTION — the UI makes
// the user review and edit before anything is saved, because OCR misreads
// happen and money amounts must be right.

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

const SKIP_LINE = /\b(subtotal|sub-total|tax|tip|gratuity|service charge|change|cash|visa|mastercard|amex|discover|debit|credit|tendered|thank|welcome|please come|server|table|guests?|order|phone|tel|www|http|invoice|receipt|copy|balance forward)\b/i;
const TOTAL_LINE = /\b(grand total|total due|amount due|balance due|total)\b/i;
// A price at the very end of the line: optional currency symbol, digits,
// decimal point or comma, exactly two decimal digits.
const PRICE_AT_END = /[$€£]?\s*(\d{1,5})[.,](\d{2})\s*-?\s*$/;
// Header lines that are clearly not a merchant name: addresses, contact
// details, register/tax ids, dates, times, pure numbers.
const NOT_MERCHANT = /\b(street|st\.|avenue|ave\.|road|rd\.|boulevard|blvd|drive|dr\.|lane|ln\.|suite|ste\.|floor|zip|tel|phone|fax|www|http|@|tax id|vat|ein|register|reg\.|cashier|terminal|invoice|receipt|order|table|server|guest)\b/i;

function cleanDescription(raw: string): string {
  let d = raw
    .replace(/[$€£]?\s*\d{1,5}[.,]\d{2}\s*-?\s*$/, "") // the price itself
    .replace(/^\s*\d+\s*[x×]\s*/i, "") // leading "2 x " quantity
    .replace(/^\s*\d+\s+/, "") // leading bare quantity "2 "
    .replace(/[.\-_#*~]+$/g, "") // trailing leaders/separators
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
    if (PRICE_AT_END.test(line) || TOTAL_LINE.test(line) || SKIP_LINE.test(line) || NOT_MERCHANT.test(line)) continue;
    const letters = (line.match(/[a-zA-ZÀ-ÿ]/g) ?? []).length;
    if (letters < 3 || letters / line.length < 0.55) continue;
    if (/\d{3,}/.test(line)) continue; // phone/zip/register numbers
    const merchant = line.replace(/[.\-_#*~:;]+$/g, "").trim();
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
 *  yyyy-mm-dd, mm/dd/yyyy (and 2-digit years), and "12 Dec 2026" /
 *  "Dec 12, 2026" forms. Ambiguous slash dates read as US mm/dd. */
function extractDate(text: string): string | null {
  let m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const iso = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  m = text.match(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|\d{2})\b/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const iso = toIsoDate(year, Number(m[1]), Number(m[2]));
    if (iso) return iso;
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
  let totalInCents: number | null = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length < 4) continue;
    const m = line.match(PRICE_AT_END);
    if (!m) continue;
    const cents = Number(m[1]) * 100 + Number(m[2]);
    if (TOTAL_LINE.test(line) && !/sub/i.test(line)) {
      // Prefer the largest total-looking line (grand total over total).
      if (totalInCents === null || cents > totalInCents) totalInCents = cents;
      continue;
    }
    if (SKIP_LINE.test(line)) continue;
    const description = cleanDescription(line);
    if (description.replace(/[^a-zA-Z]/g, "").length < 2) continue;
    if (cents <= 0) continue;
    items.push({ description: description.slice(0, 100), amountInCents: cents });
    if (items.length >= 60) break;
  }
  return { items, totalInCents, merchant: extractMerchant(lines), date: extractDate(text) };
}
