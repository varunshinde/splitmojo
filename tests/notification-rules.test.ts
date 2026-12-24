import { describe, expect, it } from "vitest";
import { expenseBatchText, isQuiet, monthlyKey, nextAllowed, tidy, type ExpenseChange } from "../lib/notification-rules";

const names: Record<string, string> = { sam: "Sam", maya: "Maya", raj: "Raj" };
const nameOf = (id: string) => names[id];
const c = (kind: string, expenseId: string, actorId = "sam", voided = false) =>
  ({ kind: `expense_${kind}`, expenseId, actorId, voided }) as ExpenseChange;
const text = (...changes: ExpenseChange[]) => expenseBatchText(changes, nameOf);

describe("notification rules", () => {
  it("quiet hours are 10 pm to 8 am where the person is", () => {
    const at = (iso: string, zone: string | null) => isQuiet(new Date(iso), zone);
    expect(at("2027-01-10T04:59:00Z", "America/Phoenix")).toBe(false); // 9:59 pm
    expect(at("2027-01-10T05:00:00Z", "America/Phoenix")).toBe(true); // 10 pm
    expect(at("2027-01-10T14:59:00Z", "America/Phoenix")).toBe(true); // 7:59 am
    expect(at("2027-01-10T15:00:00Z", "America/Phoenix")).toBe(false); // 8 am
    expect(at("2027-01-10T00:30:00Z", null)).toBe(true); // no zone: UTC
    expect(at("2027-01-10T12:00:00Z", "Not/AZone")).toBe(false); // bad zone: UTC
  });

  it("night-time sends wait for 8 am local, half-hour zones and clock changes included", () => {
    const next = (iso: string, zone: string) => nextAllowed(new Date(iso), zone).toISOString();
    expect(next("2027-01-10T18:00:00Z", "America/Phoenix")).toBe("2027-01-10T18:00:00.000Z");
    expect(next("2027-01-10T08:07:12Z", "America/Phoenix")).toBe("2027-01-10T15:00:00.000Z");
    expect(next("2027-01-10T18:00:00Z", "Asia/Kolkata")).toBe("2027-01-11T02:30:00.000Z");
    // Clocks go forward overnight on 14 March 2027: 8 am is 12:00 UTC.
    expect(next("2027-03-14T04:00:00Z", "America/New_York")).toBe("2027-03-14T12:00:00.000Z");
  });

  it("a batch reads as one line", () => {
    expect(text(c("added", "1"))).toBe("Sam added an expense");
    expect(text(c("added", "1"), c("added", "2"), c("added", "3"))).toBe("Sam added 3 expenses");
    expect(text(c("added", "1"), c("added", "2", "maya"))).toBe("Sam and Maya added 2 expenses");
    expect(text(c("added", "1"), c("added", "2", "maya"), c("changed", "3", "raj"))).toBe("Sam and 2 others added 2 expenses and changed 1");
    expect(text(c("added", "1"), c("changed", "2"), c("deleted", "3", "sam", true))).toBe("Sam added an expense, changed 1 and deleted 1");
  });

  it("each expense counts once, by what it came to", () => {
    expect(text(c("added", "1"), c("changed", "1"), c("changed", "1"))).toBe("Sam added an expense");
    expect(text(c("changed", "1"), c("changed", "1"))).toBe("Sam changed an expense");
    expect(text(c("added", "1", "sam", true), c("deleted", "1", "sam", true))).toBeNull();
    expect(text(c("deleted", "1"), c("restored", "1"))).toBeNull();
    expect(text(c("restored", "1"))).toBe("Sam changed an expense");
    expect(text()).toBeNull();
  });

  it("names cannot break out of their line or fill the screen", () => {
    expect(tidy("  Sam\n\u202e Rivera\t")).toBe("Sam Rivera");
    expect([...tidy("x".repeat(100))]).toHaveLength(40);
    expect(tidy("👩‍👩‍👧 Home").includes("\n")).toBe(false);
  });

  it("the monthly summary belongs to the first three local days", () => {
    expect(monthlyKey(new Date("2027-01-01T05:00:00Z"), "America/Phoenix")).toBeNull(); // still 31 December
    expect(monthlyKey(new Date("2027-01-01T17:00:00Z"), "America/Phoenix")).toBe("monthly:2027-01");
    expect(monthlyKey(new Date("2027-01-03T17:00:00Z"), "America/Phoenix")).toBe("monthly:2027-01");
    expect(monthlyKey(new Date("2027-01-04T17:00:00Z"), "America/Phoenix")).toBeNull();
  });
});
