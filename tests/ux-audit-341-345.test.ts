import { describe, it, expect } from "vitest";
import fs from "fs";
import { amountParseError } from "../lib/validate";
import { splitPreview } from "../lib/split-preview";
import { flashText } from "../lib/flash";

// ux-audit #341-#345 (add expense, Dec 31 midday).
const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const add = read("components/AddExpenseForm.tsx");
const group = read("components/GroupExpenseForm.tsx");
const edit = read("components/EditExpenseForm.tsx");
const actions = read("app/actions.ts");

describe("description gates Save like amount (#341)", () => {
  it("all three forms fold a trim-checked description into the save check", () => {
    for (const src of [add, group, edit]) {
      expect(src).toContain('description.trim() === ""');
      expect(src).toContain('"Add a description to save."');
      expect(src).toContain('"Add an amount to save."');
      expect(src).toContain('"Add a description and an amount to save."');
    }
    expect(add).toContain("disabled={saveBlocked}");
    expect(group).toContain("disabled={saving || !!validationError || !!missingHint}");
    expect(edit).toContain("disabled={saving || !!validationError || !!saveHint}");
  });

  it("group and edit descriptions are controlled so the check can see them", () => {
    expect(group).toContain("value={description}");
    expect(edit).toContain("value={description}");
    expect(edit).not.toContain("defaultValue={expense.description}");
  });
});

describe("validation errors render once, at their field (#342)", () => {
  it("amount error is capitalized with a grouped cap per currency", () => {
    expect(amountParseError("-5", "USD")).toBe(
      "Amount must be between 0.01 and 1,000,000.00 USD",
    );
    expect(amountParseError("999999999", "USD")).toContain("1,000,000.00");
    expect(amountParseError("10.005", "USD")).toContain("at most 2 decimal places");
    expect(amountParseError("100.5", "JPY")).toContain("no decimal places");
    expect(amountParseError("100.5", "JPY")).not.toContain("—");
    expect(amountParseError("1.2345", "KWD")).toContain("0.001");
    expect(amountParseError("15", "USD")).toBeNull();
    expect(amountParseError("", "USD")).toBeNull();
  });

  it("percent split copy has no em dash", () => {
    const r = splitPreview({
      amountCents: 4000, mode: "percentage",
      participantIds: ["a", "b", "c", "d"],
      values: { a: "10", b: "10", c: "10", d: "10" }, currency: "USD",
    });
    expect(r.error).toBe("Percentages add up to 40%: they need to total 100%.");
  });

  it("amount error sits under Amount; save line never duplicates field errors", () => {
    for (const src of [add, group, edit]) {
      expect(src).toContain('aria-live="polite" className="mt-1.5 text-sm font-medium text-owe">{amountError}</p>');
    }
    // The old duplicate: saveError (amount/split) re-rendered below Save.
    expect(add).not.toContain("{saveError}");
    expect(add).toContain("const saveHint = contextError");
  });
});

describe("future dates blocked in the form, not the API (#343)", () => {
  it("add form caps the picker at local today and blocks typed futures", () => {
    expect(add).toContain("max={localToday()}");
    expect(add).toContain('date > localToday()');
    expect(add).toContain(`"Date can't be in the future."`);
  });

  it("edit blocks only a newly chosen future date", () => {
    expect(edit).toContain("date !== expense.dateISO");
    expect(edit).toContain("expense.dateISO > today ? expense.dateISO : today");
  });

  it("server date parsing is untouched (API contract preserved)", () => {
    expect(read("lib/validate.ts")).not.toContain("future");
  });
});

describe("currency label reads in full (#344)", () => {
  it("all three forms give Currency the larger share", () => {
    for (const src of [add, group, edit]) {
      expect(src).toContain("grid-cols-[minmax(0,2fr)_minmax(0,3fr)]");
      expect(src).not.toContain("minmax(0,1fr)_10rem");
    }
  });

  it("picker button carries the full label for long names", () => {
    const picker = read("components/CurrencySelect.tsx");
    expect(picker).toContain("title={currentLabel}");
    expect(picker).toContain("aria-label={currentLabel}");
  });
});

describe("solo expense is not silent (#345)", () => {
  it("hint shows only when the sole participant is the payer", () => {
    expect(add).toContain("participantIds.length === 1 && participantIds[0] === effectivePayer");
    expect(group).toContain("participantIds.length === 1 && participantIds[0] === paidById");
    expect(add).toContain("in this split, so no one will owe anything.");
  });

  it("dashboard landing carries a saved notice, receipt/scan keep precedence", () => {
    expect(actions).toContain('notice = "solo_expense_saved"');
    expect(actions).toContain("if (!notice && !expense.groupId");
    expect(flashText("solo_expense_saved", "notice")).toContain("no balances changed");
  });
});
