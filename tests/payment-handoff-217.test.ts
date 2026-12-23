import { describe, expect, it } from "vitest";
import fs from "fs";
import {
  displayPaymentHandle,
  normalizePaymentHandle,
  paymentHandoffOptions,
  paymentProviderEligible,
  type PaymentHandles,
} from "../lib/payment-handoff";

// #217: free payment handoff. The usual settle flow is unchanged;
// these cover handle normalization, country/currency gating (fail
// closed), exact prefilled links, and the privacy boundary (handles
// never ride general user payloads).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const handles: PaymentHandles = {
  venmo: "maya-x",
  cashApp: "mayax",
  paypal: "MayaX",
  zelle: "maya@example.com",
};

describe("normalizePaymentHandle", () => {
  it("strips prefixes and pasted profile URLs", () => {
    expect(normalizePaymentHandle("venmo", "@maya-x")).toBe("maya-x");
    expect(normalizePaymentHandle("venmo", "https://venmo.com/u/maya-x")).toBe("maya-x");
    expect(normalizePaymentHandle("venmo", "venmo.com/maya-x?txn=pay")).toBe("maya-x");
    expect(normalizePaymentHandle("cashApp", "$mayax")).toBe("mayax");
    expect(normalizePaymentHandle("cashApp", "https://cash.app/$mayax/25")).toBe("mayax");
    expect(normalizePaymentHandle("paypal", "paypal.me/MayaX/25USD")).toBe("MayaX");
  });

  it("blank clears, garbage is rejected", () => {
    expect(normalizePaymentHandle("venmo", "")).toBeNull();
    expect(normalizePaymentHandle("venmo", "   ")).toBeNull();
    expect(normalizePaymentHandle("venmo", "no spaces allowed")).toBeUndefined();
    expect(normalizePaymentHandle("venmo", "ab")).toBeUndefined();
    expect(normalizePaymentHandle("cashApp", "$12345")).toBeUndefined();
    expect(normalizePaymentHandle("paypal", "maya-x")).toBeUndefined();
    expect(normalizePaymentHandle("venmo", "evil.com/maya")).toBeUndefined();
  });

  it("zelle accepts email or US phone, normalized", () => {
    expect(normalizePaymentHandle("zelle", " Maya@Example.COM ")).toBe("maya@example.com");
    expect(normalizePaymentHandle("zelle", "+1 (719) 555-0134")).toBe("7195550134");
    expect(normalizePaymentHandle("zelle", "555-0134")).toBeUndefined();
    expect(normalizePaymentHandle("zelle", "not-an-email@")).toBeUndefined();
    expect(displayPaymentHandle("zelle", "7195550134")).toBe("(719) 555-0134");
  });
});

describe("provider eligibility (country + currency, fail closed)", () => {
  it("venmo/cash/zelle are US viewer + USD only", () => {
    for (const p of ["venmo", "cashApp", "zelle"] as const) {
      expect(paymentProviderEligible(p, "US", "USD")).toBe(true);
      expect(paymentProviderEligible(p, "GB", "USD")).toBe(false);
      expect(paymentProviderEligible(p, "US", "EUR")).toBe(false);
    }
  });

  it("paypal is international for major currencies", () => {
    expect(paymentProviderEligible("paypal", "DE", "EUR")).toBe(true);
    expect(paymentProviderEligible("paypal", "US", "USD")).toBe(true);
    expect(paymentProviderEligible("paypal", "IN", "INR")).toBe(false);
  });

  it("unknown country hides everything", () => {
    for (const p of ["venmo", "cashApp", "paypal", "zelle"] as const) {
      expect(paymentProviderEligible(p, "Unknown", "USD")).toBe(false);
      expect(paymentProviderEligible(p, null, "USD")).toBe(false);
      expect(paymentProviderEligible(p, "", "USD")).toBe(false);
    }
  });
});

describe("paymentHandoffOptions", () => {
  it("builds exact prefilled links for a US payer in USD", () => {
    const options = paymentHandoffOptions({
      handles,
      viewerCountry: "US",
      currency: "USD",
      amountCents: 4250,
    });
    expect(options.map((o) => o.provider)).toEqual(["venmo", "cashApp", "paypal", "zelle"]);
    expect(options[0].href).toBe(
      "https://venmo.com/maya-x?txn=pay&amount=42.50&note=SplitMojo%20settle-up",
    );
    expect(options[0].displayHandle).toBe("@maya-x");
    expect(options[1].href).toBe("https://cash.app/$mayax/42.50");
    expect(options[2].href).toBe("https://paypal.me/MayaX/42.50USD");
    expect(options[3].href).toBeNull();
    expect(options[3].copyValue).toBe("maya@example.com");
  });

  it("non-US viewer sees only PayPal; non-USD hides US providers", () => {
    const gb = paymentHandoffOptions({ handles, viewerCountry: "GB", currency: "GBP", amountCents: 1000 });
    expect(gb.map((o) => o.provider)).toEqual(["paypal"]);
    expect(gb[0].href).toBe("https://paypal.me/MayaX/10.00GBP");
    const eurUs = paymentHandoffOptions({ handles, viewerCountry: "US", currency: "EUR", amountCents: 1000 });
    expect(eurUs.map((o) => o.provider)).toEqual(["paypal"]);
  });

  it("no handles or bad amount means no panel", () => {
    expect(
      paymentHandoffOptions({
        handles: { venmo: null, cashApp: null, paypal: null, zelle: null },
        viewerCountry: "US",
        currency: "USD",
        amountCents: 100,
      }),
    ).toEqual([]);
    expect(paymentHandoffOptions({ handles, viewerCountry: "US", currency: "USD", amountCents: 0 })).toEqual([]);
    expect(paymentHandoffOptions({ handles, viewerCountry: "Unknown", currency: "USD", amountCents: 100 })).toEqual([]);
  });
});

describe("privacy and flow boundaries (source)", () => {
  it("handles never ride publicUserSelect or friend/group payloads", () => {
    const data = read("lib/data.ts");
    const select = data.slice(data.indexOf("publicUserSelect"), data.indexOf("};", data.indexOf("publicUserSelect")));
    expect(select).not.toContain("Handle");
  });

  it("settle page fetches handles only when the viewer owes", () => {
    const page = read("app/settle/page.tsx");
    expect(page).toContain("viewerOwes");
    expect(page).toContain("venmoHandle: true");
  });

  it("ritual shows handoff payer-only, below the primary, never auto-records", () => {
    const ritual = read("components/SettleRitual.tsx");
    expect(ritual).toContain("youPay && check.ok && paymentHandles");
    expect(ritual.indexOf("SubmitButton")).toBeLessThan(ritual.indexOf("Pay {shortOther} in an app first"));
    expect(ritual).toContain('target="_blank"');
    expect(ritual).toContain("SplitMojo doesn");
  });

  it("account deletion clears handles", () => {
    const auth = read("lib/account-deletion.ts");
    expect(auth).toContain("venmoHandle: null");
    expect(auth).toContain("zelleHandle: null");
  });

  it("migration is additive nullable columns", () => {
    const sql = read("prisma/migrations/20261219060000_payment_handles/migration.sql");
    expect(sql.match(/ADD COLUMN/g)).toHaveLength(4);
    expect(sql).not.toMatch(/DROP|NOT NULL/);
  });
});
