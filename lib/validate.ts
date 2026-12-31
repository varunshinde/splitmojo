// Strict server-side input validation, shared by all server actions.
import {
  amountStep, currencyDecimals, isSupportedCurrency, maxMinorFor, minorPerMajor,
} from "./currency";
// Every action reads only the named fields it expects (extra form fields are
// ignored by construction) and validates them through these helpers.

export const MAX_AMOUNT_CENTS = 100_000_000; // USD $1,000,000 sanity bound; per-currency cap is maxMinorFor()
export const MAX_NAME_LEN = 100;
export const MAX_DESCRIPTION_LEN = 200;
export const MAX_NOTES_LEN = 1000;
export const MAX_CATEGORY_LEN = 50;
export const MAX_GROUP_NAME_LEN = 100;
export const MAX_GROUP_INVITEES = 20; // per group-create request (F3: bulk-invite / DB-bloat guard)

export function capString(value: unknown, max: number, label: string): string {
  const s = String(value ?? "").trim();
  if (s.length > max) throw new Error(`${label} must be at most ${max} characters`);
  return s;
}

export function requireString(value: unknown, max: number, label: string): string {
  const s = capString(value, max, label);
  if (!s) throw new Error(`${label} is required`);
  return s;
}

/** True when the value carries a fraction of the currency's smallest
 *  unit (USD 12.345, JPY 100.5, KWD 1.2345). Trailing zeros (12.340)
 *  are exact and pass. String-based so float noise (19.99 * 100) never
 *  false-positives; exponent forms fall back to a value check. */
export function hasSubMinorUnit(raw: unknown, currency = "USD"): boolean {
  const decimals = currencyDecimals(currency);
  const s = String(raw ?? "").trim();
  const m = /^-?\d+\.(\d+)$/.exec(s);
  if (m) return m[1].length > decimals && /[1-9]/.test(m[1].slice(decimals));
  const n = Number(s);
  if (!Number.isFinite(n)) return false;
  const scale = minorPerMajor(currency);
  return Math.abs(n * scale - Math.round(n * scale)) > 1e-6;
}

/** Back-compat name: fraction of a cent, for 2-decimal currencies. */
export function hasSubCent(raw: unknown): boolean {
  return hasSubMinorUnit(raw, "USD");
}

/** Parse a decimal form amount ("12.34") into positive integer minor
 *  units of `currency` (#185: JPY "12000" -> 12000, KWD "1.234" ->
 *  1234). Sub-minor-unit input rejects instead of silently rounding
 *  (#129): the recorded amount must be the amount the user typed.
 *  String-exact: no float ever touches the digits. */
/** Grouped major-unit text for user-facing bounds (#342): the cap
 *  reads 1,000,000.00 like every other money string, never 1000000.00. */
function groupedMinorText(minor: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  const scale = minorPerMajor(currency);
  const whole = Math.floor(minor / scale).toLocaleString("en-US");
  return decimals === 0 ? whole : `${whole}.${String(minor % scale).padStart(decimals, "0")}`;
}

export function parseAmountCents(raw: unknown, currency = "USD"): number {
  const decimals = currencyDecimals(currency);
  const maxMinor = maxMinorFor(currency);
  const range = `Amount must be between ${amountStep(currency)} and ${groupedMinorText(maxMinor, currency)} ${currency}`;
  let s = String(raw ?? "").trim();
  // Accept well-formed grouped input ("1,234.56") so pasting a displayed
  // amount round-trips instead of silently parsing as 1 (#131). Other
  // comma forms (1,5 / 1.234,56) still reject below.
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m || hasSubMinorUnit(s, currency)) {
    throw new Error(
      decimals === 0
        ? `${range}, with no decimal places: ${currency} has no smaller unit`
        : `${range}, with at most ${decimals} decimal places`,
    );
  }
  const fraction = (m[3] ?? "").slice(0, decimals).padEnd(decimals, "0");
  const minor = Number(m[2]) * minorPerMajor(currency) + (fraction ? Number(fraction) : 0);
  if (m[1] === "-" || !Number.isSafeInteger(minor) || minor <= 0 || minor > maxMinor) {
    throw new Error(range);
  }
  return minor;
}

/** Parse an exact-split share: like parseAmountCents but zero is a
 *  valid share. Negative or sub-minor-unit input rejects. */
export function parseExactMinor(raw: unknown, currency = "USD"): number {
  const text = String(raw ?? "").trim();
  if (text === "" || /^0+(\.0+)?$/.test(text)) return 0;
  return parseAmountCents(text, currency);
}

/**
 * Parse an expense calendar date (#146). Strict YYYY-MM-DD only,
 * stored at UTC midnight: an expense date is a timezone-free
 * calendar date that must never shift by viewer. Datetimes/offsets
 * are rejected (they would move the calendar day), and impossible
 * dates (2026-02-31) are rejected instead of rolling into March.
 * Empty defaults to today's UTC calendar date for API compatibility
 * (the web form always sends the viewer's local date; API clients
 * should send the date explicitly).
 */
export function parseDate(raw: unknown): Date {
  const s = String(raw ?? "").trim();
  if (!s) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) throw new Error("invalid date");
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new Error("invalid date");
  }
  return d;
}

export function parseCurrency(raw: unknown): string {
  const c = String(raw ?? "USD").trim().toUpperCase();
  if (!isSupportedCurrency(c)) {
    throw new Error(`currency "${c}" is not a supported currency code`);
  }
  return c;
}

/**
 * Validate a post-action "back" redirect target. Only same-origin absolute
 * paths are allowed through: a string starting with exactly one "/".
 * Protocol-relative URLs ("//evil.com"), backslash tricks ("/\\evil"),
 * absolute URLs ("https://evil.com") and anything with control characters
 * all fall back to "/dashboard" — an open-redirect guard for form-supplied
 * redirect targets.
 */
export function safeBackPath(raw: unknown): string {
  if (typeof raw !== "string") return "/dashboard";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/dashboard";
  if (raw.includes("\\") || raw.includes("://")) return "/dashboard";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/dashboard";
  return raw;
}

// --- Receipt uploads ---------------------------------------------------------

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024; // 10 MB hard per-file cap
export const ALLOWED_RECEIPT_MIME: Record<string, string[]> = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
  "application/pdf": [".pdf"],
};

// Magic-byte signatures per allowed type. The client-declared mime type is
// never trusted on its own (F7): the file's leading bytes must match the
// type it claims to be, so an HTML file renamed to .png is rejected.
const MAGIC: Record<string, (d: Buffer) => boolean> = {
  "image/png": (d) => d.length >= 8 && d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47,
  "image/jpeg": (d) => d.length >= 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff,
  "image/webp": (d) => d.length >= 12 && d.toString("ascii", 0, 4) === "RIFF" && d.toString("ascii", 8, 12) === "WEBP",
  "image/gif": (d) => d.length >= 6 && (d.toString("ascii", 0, 6) === "GIF87a" || d.toString("ascii", 0, 6) === "GIF89a"),
  "application/pdf": (d) => d.length >= 5 && d.toString("ascii", 0, 5) === "%PDF-",
};

export function sniffReceiptMime(data: Buffer): string | null {
  for (const [mime, check] of Object.entries(MAGIC)) {
    if (check(data)) return mime;
  }
  return null;
}

/** Validate a receipt upload: size cap, a DECLARED type is required, the
 *  extension must match it, and the file bytes must actually be that type. */
export function assertValidUpload(fileName: string, data: Buffer, mimeType?: string): void {
  const sizeBytes = data.byteLength;
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) throw new Error("empty file");
  if (sizeBytes > MAX_RECEIPT_BYTES) throw new Error(`file exceeds the ${MAX_RECEIPT_BYTES / (1024 * 1024)}MB limit`);
  if (!mimeType) throw new Error("a file type is required");
  const exts = ALLOWED_RECEIPT_MIME[mimeType];
  if (!exts) throw new Error("only image or PDF receipts are allowed");
  const lower = fileName.toLowerCase();
  if (!exts.some((e) => lower.endsWith(e))) throw new Error("file extension does not match its type");
  const sniffed = sniffReceiptMime(data);
  if (sniffed !== mimeType) {
    throw new Error(`file contents do not match its declared type (${mimeType})`);
  }
}

/** Non-throwing parseAmountCents for live form previews: null when the
 *  text is empty or not a valid amount in this currency. */
export function tryParseAmountCents(raw: unknown, currency = "USD"): number | null {
  if (String(raw ?? "").trim() === "") return null;
  try {
    return parseAmountCents(raw, currency);
  } catch {
    return null;
  }
}

/** The literal parse error for a non-empty amount, for form copy;
 *  null when empty or valid. */
export function amountParseError(raw: unknown, currency = "USD"): string | null {
  if (String(raw ?? "").trim() === "") return null;
  try {
    parseAmountCents(raw, currency);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Enter a valid amount.";
  }
}
