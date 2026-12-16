import { describe, expect, it } from "vitest";
import { formatCompactAmount, formatMoney } from "@/lib/format";

// #77: six full "USD nnn.nn" month labels overlap on a 390px phone.
// Compact labels are whole units, rounded, currency stated once in copy.
describe("formatCompactAmount", () => {
  it("renders the #77 screenshot months as short whole units", () => {
    expect(formatCompactAmount(5500)).toBe("55");
    expect(formatCompactAmount(74700)).toBe("747");
    expect(formatCompactAmount(83900)).toBe("839");
    expect(formatCompactAmount(21500)).toBe("215");
    expect(formatCompactAmount(56250)).toBe("563");
    expect(formatCompactAmount(12997)).toBe("130");
  });

  it("keeps zero and sub-unit amounts honest", () => {
    expect(formatCompactAmount(0)).toBe("0");
    expect(formatCompactAmount(49)).toBe("<1");
    expect(formatCompactAmount(50)).toBe("1");
  });

  it("groups thousands and compacts very large months", () => {
    expect(formatCompactAmount(1234500)).toBe("12,345");
    expect(formatCompactAmount(9999900)).toBe("99,999");
    expect(formatCompactAmount(12345600)).toBe("123.5k");
    expect(formatCompactAmount(10000000)).toBe("100k");
    expect(formatCompactAmount(123456700)).toBe("1.2M");
  });

  it("preserves sign", () => {
    expect(formatCompactAmount(-12997)).toBe("-130");
    expect(formatCompactAmount(-49)).toBe("-<1");
  });

  it("exact format is unchanged", () => {
    expect(formatMoney(11697)).toBe("USD 116.97");
    expect(formatMoney(11697, "EUR")).toBe("EUR 116.97");
  });
});
