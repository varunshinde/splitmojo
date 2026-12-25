// #217: free payment handoff. SplitMojo never processes the payment;
// it only builds a prefilled link (or a copyable identifier for Zelle,
// which has no third-party deep link) to the recipient's own payment
// app, and the usual record-then-confirm settle flow is unchanged.
//
// Pure functions only: handle normalization/validation, provider
// eligibility by viewer country + ledger currency, and link building.
// Handles are unverified free text the owner typed in Settings, so
// validation is strict about shape (no paths, queries, or URLs left
// in the stored value) and the UI always shows the full handle.

export interface PaymentHandles {
  venmo: string | null;
  cashApp: string | null;
  paypal: string | null;
  zelle: string | null;
}

export const EMPTY_PAYMENT_HANDLES: PaymentHandles = {
  venmo: null,
  cashApp: null,
  paypal: null,
  zelle: null,
};

export type PaymentProvider = "venmo" | "cashApp" | "paypal" | "zelle";

export const PAYMENT_PROVIDER_LABEL: Record<PaymentProvider, string> = {
  venmo: "Venmo",
  cashApp: "Cash App",
  paypal: "PayPal",
  zelle: "Zelle",
};

/** Strip a pasted profile URL down to its first path segment. */
function stripProfileUrl(raw: string, hosts: string[]): string {
  let value = raw.trim();
  const lower = value.toLowerCase();
  for (const host of hosts) {
    const idx = lower.indexOf(host);
    if (idx !== -1) {
      value = value.slice(idx + host.length);
      break;
    }
  }
  // Drop any remaining path/query/fragment: a handle is one segment.
  value = value.split(/[/?#]/)[0] ?? "";
  return value.trim();
}

/**
 * Normalize one handle field. Returns the stored value, null for
 * blank (clears the handle), or undefined when the input is present
 * but not a plausible handle for that provider.
 */
export function normalizePaymentHandle(
  provider: PaymentProvider,
  raw: string | null | undefined,
): string | null | undefined {
  const input = (raw ?? "").trim();
  if (!input) return null;
  if (provider === "zelle") return normalizeZelle(input);
  if (provider === "venmo") {
    const value = stripProfileUrl(input, ["venmo.com/u/", "venmo.com/"]).replace(/^@+/, "");
    // Venmo usernames: letters, digits, hyphens, underscores.
    return /^[A-Za-z0-9][A-Za-z0-9_-]{2,29}$/.test(value) ? value : undefined;
  }
  if (provider === "cashApp") {
    const value = stripProfileUrl(input, ["cash.app/", "cash.me/"]).replace(/^\$+/, "");
    // $Cashtags: 1-20 letters/digits/underscores, must contain a letter.
    return /^[A-Za-z0-9_]{1,20}$/.test(value) && /[A-Za-z]/.test(value) ? value : undefined;
  }
  // PayPal.me names: letters and digits only.
  const value = stripProfileUrl(input, ["paypal.me/", "paypal.com/paypalme/"]).replace(/^@+/, "");
  return /^[A-Za-z0-9]{1,30}$/.test(value) ? value : undefined;
}

function normalizeZelle(input: string): string | undefined {
  const value = input.trim();
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254 ? email : undefined;
  }
  // US phone: keep digits, drop a leading country code 1.
  let digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return /^[2-9]\d{9}$/.test(digits) ? digits : undefined;
}

/** Display form of a stored handle, prefix included. */
export function displayPaymentHandle(provider: PaymentProvider, handle: string): string {
  if (provider === "venmo") return `@${handle}`;
  if (provider === "cashApp") return `$${handle}`;
  if (provider === "paypal") return `paypal.me/${handle}`;
  // Zelle phone numbers read better grouped; emails as-is.
  return /^\d{10}$/.test(handle)
    ? `(${handle.slice(0, 3)}) ${handle.slice(3, 6)}-${handle.slice(6)}`
    : handle;
}

// Provider availability (#217 owner constraint: a provider shows only
// where it operates, based on the viewer's country; unknown country
// fails closed and settle looks exactly as before). Venmo, Zelle, and
// Cash App are US-only services (Cash App's UK service closed in
// 2024) and settle in USD. PayPal.me is international; it is offered
// for the major currencies PayPal.me amount links support well.
const PAYPAL_CURRENCIES = new Set(["USD", "EUR", "GBP", "CAD", "AUD"]);

export function paymentProviderEligible(
  provider: PaymentProvider,
  viewerCountry: string | null | undefined,
  currency: string,
): boolean {
  const country = (viewerCountry ?? "").trim().toUpperCase();
  if (!country || country === "UNKNOWN") return false;
  if (provider === "paypal") return PAYPAL_CURRENCIES.has(currency);
  return country === "US" && currency === "USD";
}

export interface PaymentHandoffOption {
  provider: PaymentProvider;
  label: string;
  /** Full display handle, e.g. "@maya-x" or "$mayax". */
  displayHandle: string;
  /** Prefilled payment link; null for Zelle (copy-only). */
  href: string | null;
  /** Value the copy button puts on the clipboard (Zelle only). */
  copyValue: string | null;
}

function amountText(amountCents: number): string {
  return (amountCents / 100).toFixed(2);
}

/**
 * The handoff options for one settle amount. Empty when nothing is
 * eligible — the caller renders no panel at all in that case.
 * Amounts are integer minor units; every eligible currency here has
 * 2 decimals, so cents map directly.
 */
export function paymentHandoffOptions(args: {
  handles: PaymentHandles;
  viewerCountry: string | null | undefined;
  currency: string;
  amountCents: number;
}): PaymentHandoffOption[] {
  const { handles, viewerCountry, currency, amountCents } = args;
  if (!Number.isInteger(amountCents) || amountCents <= 0) return [];
  const amount = amountText(amountCents);
  const note = encodeURIComponent("SplitMojo settle-up");
  const options: PaymentHandoffOption[] = [];
  const add = (provider: PaymentProvider, href: string | null, copyValue: string | null) => {
    const handle = handles[provider];
    if (!handle || !paymentProviderEligible(provider, viewerCountry, currency)) return;
    options.push({
      provider,
      label: PAYMENT_PROVIDER_LABEL[provider],
      displayHandle: displayPaymentHandle(provider, handle),
      href,
      copyValue,
    });
  };
  if (handles.venmo) {
    add("venmo", `https://venmo.com/${encodeURIComponent(handles.venmo)}?txn=pay&amount=${amount}&note=${note}`, null);
  }
  if (handles.cashApp) {
    add("cashApp", `https://cash.app/$${encodeURIComponent(handles.cashApp)}/${amount}`, null);
  }
  if (handles.paypal) {
    add("paypal", `https://paypal.me/${encodeURIComponent(handles.paypal)}/${amount}${currency}`, null);
  }
  if (handles.zelle) {
    add("zelle", null, handles.zelle);
  }
  return options;
}

/** Expected-shape copy per provider, shared by inline errors + hints (#277). */
export const PAYMENT_HANDLE_HINT: Record<PaymentProvider, string> = {
  venmo: "Venmo usernames are 3-30 letters, digits, hyphens, or underscores, with no spaces.",
  cashApp: "Cash App $Cashtags are 1-20 letters, digits, or underscores and include a letter, with no spaces.",
  paypal: "PayPal.me names are letters and digits only, with no spaces.",
  zelle: "Enter a valid email address or a 10-digit US phone number.",
};

export interface PaymentHandlesFormState {
  status: "idle" | "error" | "saved";
  /** Raw values as typed, echoed back so an error never loses input. */
  values: Record<PaymentProvider, string>;
  errors: Partial<Record<PaymentProvider, string>>;
  /** Display forms actually stored, on success. */
  saved: string[];
}

/** Validate all four fields at once (#277): every invalid field gets
 *  its own message; saving stays all-or-nothing. */
export function validatePaymentHandles(raw: Record<PaymentProvider, string>): {
  normalized: Record<PaymentProvider, string | null>;
  errors: Partial<Record<PaymentProvider, string>>;
} {
  const providers: PaymentProvider[] = ["venmo", "cashApp", "paypal", "zelle"];
  const normalized = {} as Record<PaymentProvider, string | null>;
  const errors: Partial<Record<PaymentProvider, string>> = {};
  for (const provider of providers) {
    const value = normalizePaymentHandle(provider, raw[provider]);
    if (value === undefined) {
      errors[provider] = `${PAYMENT_PROVIDER_LABEL[provider]} handle doesn't look right. ${PAYMENT_HANDLE_HINT[provider]}`;
      normalized[provider] = null;
    } else {
      normalized[provider] = value;
    }
  }
  return { normalized, errors };
}
