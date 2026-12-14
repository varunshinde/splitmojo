import { describe, it, expect } from "vitest";
import { checkSettleAmount, settleButtonLabel, settleSentence } from "../lib/settle";

describe("settle amount validation (pure)", () => {
  it("classifies exact, partial, and overpay against the balance", () => {
    expect(checkSettleAmount("142.00", 14200)).toEqual({ ok: true, cents: 14200, kind: "exact", remainingCents: 0 });
    expect(checkSettleAmount("50", 14200)).toEqual({ ok: true, cents: 5000, kind: "partial", remainingCents: 9200 });
    expect(checkSettleAmount("200", 14200)).toEqual({ ok: true, cents: 20000, kind: "overpay", remainingCents: -5800 });
  });

  it("rejects empty, non-numeric, zero, negative, and absurd amounts", () => {
    for (const raw of ["", "  ", "abc", "0", "0.00", "-5", "2000000"]) {
      expect(checkSettleAmount(raw, 14200).ok, raw).toBe(false);
    }
  });

  it("rounds to cents like the server parser", () => {
    expect(checkSettleAmount("10.005", 14200)).toMatchObject({ ok: true, cents: 1001 });
    expect(checkSettleAmount(" 42.5 ", 14200)).toMatchObject({ ok: true, cents: 4250 });
  });
});

describe("settle copy (pure)", () => {
  const base = { otherName: "Arjun", currency: "USD" };

  it("exact payment clears everything, with confirmation named", () => {
    const check = checkSettleAmount("142", 14200);
    expect(settleSentence({ ...base, youPay: true, check })).toBe(
      "Paying Arjun USD 142.00 clears everything between you two, once Arjun confirms.",
    );
    expect(settleSentence({ ...base, youPay: false, check })).toBe(
      "Arjun paying you USD 142.00 clears everything between you two, once Arjun confirms.",
    );
  });

  it("partial payment says what remains, in the right direction", () => {
    const check = checkSettleAmount("50", 14200);
    expect(settleSentence({ ...base, youPay: true, check })).toContain("leaves USD 92.00 still to settle");
    expect(settleSentence({ ...base, youPay: false, check })).toContain("leaves USD 92.00 still owed to you");
  });

  it("overpay says the direction flips", () => {
    const check = checkSettleAmount("200", 14200);
    expect(settleSentence({ ...base, youPay: true, check })).toContain("Arjun will owe you USD 58.00");
    expect(settleSentence({ ...base, youPay: false, check })).toContain("you will owe Arjun USD 58.00");
  });

  it("group scope replaces the between-you-two scope", () => {
    const check = checkSettleAmount("142", 14200);
    expect(settleSentence({ ...base, youPay: true, check, groupName: "Goa trip" })).toContain(
      "clears everything in Goa trip",
    );
  });

  it("button label is literal and carries the live amount", () => {
    expect(settleButtonLabel("Arjun", true, "USD", checkSettleAmount("142", 14200))).toBe("Pay Arjun USD 142.00");
    expect(settleButtonLabel("Arjun", false, "USD", checkSettleAmount("50", 14200))).toBe(
      "Record Arjun paid you USD 50.00",
    );
    expect(settleButtonLabel("Arjun", true, "USD", checkSettleAmount("", 14200))).toBe("Pay Arjun");
  });
});
