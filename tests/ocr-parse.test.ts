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
