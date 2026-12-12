import { describe, it, expect } from "vitest";
import { parseReceiptText } from "../lib/ocr-parse";

const RECEIPT = `
TASCA DO CHICO
Rua Garrett 12, Lisbon
Tel: 213 420 000

Grilled sardines        18.00
Seafood rice for two    32.00
2 x Vinho verde         14.00
Octopus salad           21.00
Pasteis de nata          9.00

Subtotal                94.00
Tax                      5.64
Tip                     10.00
TOTAL                  109.64
Cash                   120.00
Change                  10.36
Thank you!
`;

describe("parseReceiptText", () => {
  it("extracts item lines with prices and skips the bill footer", () => {
    const { items } = parseReceiptText(RECEIPT);
    expect(items.map((i) => i.description)).toEqual([
      "Grilled sardines",
      "Seafood rice for two",
      "Vinho verde",
      "Octopus salad",
      "Pasteis de nata",
    ]);
    expect(items.map((i) => i.amountInCents)).toEqual([1800, 3200, 1400, 2100, 900]);
  });

  it("captures the printed total separately", () => {
    const { totalInCents } = parseReceiptText(RECEIPT);
    expect(totalInCents).toBe(10964);
  });

  it("handles $ signs and decimal commas", () => {
    const { items, totalInCents } = parseReceiptText("Coffee $3.50\nCroissant 4,25\nTotal $7.75\n");
    expect(items).toEqual([
      { description: "Coffee", amountInCents: 350 },
      { description: "Croissant", amountInCents: 425 },
    ]);
    expect(totalInCents).toBe(775);
  });

  it("returns nothing for text without priced lines", () => {
    const { items, totalInCents } = parseReceiptText("hello world\nno prices here\n");
    expect(items).toEqual([]);
    expect(totalInCents).toBeNull();
  });
});

describe("parseReceiptText merchant + date (scan-first prefill)", () => {
  it("reads the merchant from the header, skipping address/contact lines", () => {
    expect(parseReceiptText(RECEIPT).merchant).toBe("TASCA DO CHICO");
    const cafe = "Blue Bottle Coffee\n315 Linden Street\nTel: 415 555 0100\nLatte 5.50\nTotal 5.50\n";
    expect(parseReceiptText(cafe).merchant).toBe("Blue Bottle Coffee");
  });

  it("returns null merchant when the header is only numbers/footers", () => {
    expect(parseReceiptText("123456\nTotal 9.99\n").merchant).toBeNull();
  });

  it("extracts dates in common receipt formats", () => {
    expect(parseReceiptText("Cafe\n2026-11-02 14:31\nCoffee 3.50\nTotal 3.50\n").date).toBe("2026-11-02");
    expect(parseReceiptText("Cafe\n11/02/2026\nCoffee 3.50\nTotal 3.50\n").date).toBe("2026-11-02");
    expect(parseReceiptText("Cafe\n11/02/26\nCoffee 3.50\nTotal 3.50\n").date).toBe("2026-11-02");
    expect(parseReceiptText("Cafe\n2 Nov 2026\nCoffee 3.50\nTotal 3.50\n").date).toBe("2026-11-02");
    expect(parseReceiptText("Cafe\nNov 2, 2026\nCoffee 3.50\nTotal 3.50\n").date).toBe("2026-11-02");
  });

  it("rejects impossible and future dates", () => {
    expect(parseReceiptText("Cafe\n2026-02-30\nCoffee 3.50\n").date).toBeNull();
    expect(parseReceiptText("Cafe\n2999-01-01\nCoffee 3.50\n").date).toBeNull();
    expect(parseReceiptText("Cafe\nCoffee 3.50\nTotal 3.50\n").date).toBeNull();
  });
});

describe("parseReceiptText owner-reported messiness", () => {
  it("handles thousands separators in items and total", () => {
    const parsed = parseReceiptText(
      "GRAND HOTEL\nRoom Charge 1,149.00\nBreakfast 64.00\nSubtotal 1,213.00\nTaxes 145.56\nBALANCE DUE 1,358.56\n",
    );
    expect(parsed.items).toEqual([
      { description: "Room Charge", amountInCents: 114900 },
      { description: "Breakfast", amountInCents: 6400 },
    ]);
    expect(parsed.totalInCents).toBe(135856);
  });

  it("handles european grouping and decimal comma", () => {
    const parsed = parseReceiptText("Hotel Wien\nZimmer 1.149,00\nFrühstück 64,00\nGESAMT 1.213,00\n");
    expect(parsed.items.map((i) => i.amountInCents)).toEqual([114900, 6400]);
    expect(parsed.totalInCents).toBe(121300);
  });

  it("reads non-english totals and skips subtotal/tax words", () => {
    const parsed = parseReceiptText(
      "Cafe Central\nMelange 4,90\nSachertorte 7,50\nZwischensumme 12,40\nMwSt 1,24\nGESAMT 13,64\n",
    );
    expect(parsed.items.map((i) => i.description)).toEqual(["Melange", "Sachertorte"]);
    expect(parsed.totalInCents).toBe(1364);
  });

  it("skips discount/savings lines and negative amounts", () => {
    const parsed = parseReceiptText(
      "FRESH MARKET\nBananas 3.47\nMember Savings -2.00\nCoupon 1.00\nSUB TOTAL 2.47\nTOTAL DUE 2.47\n",
    );
    expect(parsed.items).toEqual([{ description: "Bananas", amountInCents: 347 }]);
    expect(parsed.totalInCents).toBe(247);
  });

  it("normalizes OCR digit confusions inside price tokens", () => {
    const parsed = parseReceiptText("Cafe\nLatte 5.5O\nCroissant l2.99\nTOTAL 18.49\n");
    expect(parsed.items.map((i) => i.amountInCents)).toEqual([550, 1299]);
    const total = parseReceiptText("Cafe\nLatte 25.42\nTOTAL 3O.92\n");
    expect(total.totalInCents).toBe(3092);
  });

  it("accepts whole-dollar prices with a currency symbol only", () => {
    const parsed = parseReceiptText("Taco Truck\nBurrito $12\nJarritos $3.50\nTotal $15.50\n");
    expect(parsed.items).toEqual([
      { description: "Burrito", amountInCents: 1200 },
      { description: "Jarritos", amountInCents: 350 },
    ]);
    // Bare integers are quantities/years, never prices.
    expect(parseReceiptText("Cafe\nTable 12\nCoffee 3.50\n").items).toHaveLength(1);
  });

  it("strips quantity-at-unit-price prefixes and tax flags", () => {
    const parsed = parseReceiptText(
      "Taco Truck\n3 @ $4.50 Street Taco $13.50\nMilk 4.99 A\nEggs 6.49 T\nTotal 24.98\n",
    );
    expect(parsed.items).toEqual([
      { description: "Street Taco", amountInCents: 1350 },
      { description: "Milk", amountInCents: 499 },
      { description: "Eggs", amountInCents: 649 },
    ]);
  });

  it("prefers amount-due over plain total and ignores cash lines", () => {
    const parsed = parseReceiptText("Cafe\nLatte 5.50\nTotal 5.50\nCash 20.00\nChange 14.50\n");
    expect(parsed.totalInCents).toBe(550);
    const due = parseReceiptText("Cafe\nLatte 5.50\nTOTAL 5.50\nAMOUNT DUE 5.50\n");
    expect(due.totalInCents).toBe(550);
  });

  it("reads dot dates as european dd.mm.yyyy and forces day-first over 12", () => {
    expect(parseReceiptText("Cafe\n05.12.2026\nCoffee 3,50\n").date).toBe("2026-12-05");
    expect(parseReceiptText("Cafe\n13/02/2026\nCoffee 3.50\n").date).toBe("2026-02-13");
    expect(parseReceiptText("Cafe\n11/02/2026\nCoffee 3.50\n").date).toBe("2026-11-02");
  });
});
