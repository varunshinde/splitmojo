import { describe, expect, it } from "vitest";
import {
  calendarDateInZone,
  calendarDateKey,
  instantYearMonth,
  validTimeZone,
  viewerCalendarNow,
} from "../lib/viewer-time";
import {
  currentMonthKey,
  myShareEntries,
  parseInsightsSelection,
  summarizeInsights,
  summarizeInsightsRange,
} from "../lib/insights";
import { parseDate } from "../lib/validate";

// #146 item 11 + #215 class: expense dates are timezone-free calendar
// dates; "today / this month" follow the viewer's local calendar via
// the browser IANA zone; instants display/group viewer-local.

describe("viewerCalendarNow", () => {
  it("Denver late evening on Dec 31 is still December, not January", () => {
    // 2026-12-31 23:30 MST = 2027-01-01 06:30 UTC
    const now = viewerCalendarNow(new Date("2027-01-01T06:30:00Z"), "America/Denver");
    expect(now.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(currentMonthKey(now)).toBe("2026-12");
  });

  it("Auckland just after midnight Jan 1 is already January", () => {
    // 2027-01-01 00:30 NZDT (UTC+13) = 2026-12-31 11:30 UTC
    const now = viewerCalendarNow(new Date("2026-12-31T11:30:00Z"), "Pacific/Auckland");
    expect(now.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(currentMonthKey(now)).toBe("2027-01");
  });

  it("US evening is not tomorrow (#215 class)", () => {
    // 2026-12-18 20:00 MST = 2026-12-19 03:00 UTC
    const now = viewerCalendarNow(new Date("2026-12-19T03:00:00Z"), "America/Denver");
    expect(now.toISOString().slice(0, 10)).toBe("2026-12-18");
  });

  it("DST transition days resolve to the right calendar date", () => {
    // Spring forward 2026-03-08 in Denver; 01:30 MST = 08:30 UTC,
    // and 03:30 MDT (after the skip) = 09:30 UTC — same calendar day.
    expect(
      calendarDateKey(calendarDateInZone(new Date("2026-03-08T08:30:00Z"), "America/Denver")),
    ).toBe("2026-03-08");
    expect(
      calendarDateKey(calendarDateInZone(new Date("2026-03-08T09:30:00Z"), "America/Denver")),
    ).toBe("2026-03-08");
    // Fall back 2026-11-01: the repeated 01:30 hour, both occurrences.
    expect(
      calendarDateKey(calendarDateInZone(new Date("2026-11-01T07:30:00Z"), "America/Denver")),
    ).toBe("2026-11-01");
    expect(
      calendarDateKey(calendarDateInZone(new Date("2026-11-01T08:30:00Z"), "America/Denver")),
    ).toBe("2026-11-01");
  });

  it("invalid or absent zone falls back to UTC, never throws", () => {
    const instant = new Date("2027-01-01T06:30:00Z");
    for (const raw of [null, undefined, "", "Not/AZone", "America/Denver; DROP", "x".repeat(200)]) {
      expect(validTimeZone(raw)).toBeNull();
      expect(viewerCalendarNow(instant, raw).toISOString().slice(0, 10)).toBe("2027-01-01");
    }
    expect(validTimeZone("America/Denver")).toBe("America/Denver");
  });

  it("settlement instant groups by viewer-local month", () => {
    // 2026-12-31 20:00 MST = 2027-01-01 03:00 UTC
    const instant = new Date("2027-01-01T03:00:00Z");
    expect(instantYearMonth(instant, "America/Denver")).toEqual({ year: 2026, month: 12 });
    expect(instantYearMonth(instant, null)).toEqual({ year: 2027, month: 1 });
  });
});

const exp = (id: string, date: string, myCents: number) => ({
  id,
  description: id,
  category: "Dining out",
  currency: "USD",
  date: new Date(date + "T00:00:00Z"),
  voidedAt: null,
  group: null,
  paidById: "me",
  paidBy: { id: "me", name: "Me" },
  splits: [{ userId: "me", amountOwedInCents: myCents, user: { id: "me", name: "Me" } }],
});

describe("insights bucketing by viewer-local today", () => {
  const entries = myShareEntries(
    [exp("dec31", "2026-12-31", 3100), exp("dec01", "2026-12-01", 1000), exp("jan01", "2027-01-01", 9900)],
    "me",
    "USD",
  );

  it("Denver Dec 31 evening: December is current, 31 elapsed days, Jan 1 expense excluded", () => {
    const now = viewerCalendarNow(new Date("2027-01-01T06:30:00Z"), "America/Denver");
    const selection = parseInsightsSelection(undefined, undefined, now);
    expect(selection).toEqual({ kind: "month", month: "2026-12" });
    const summary = summarizeInsightsRange(entries, selection, { type: "everyone" }, "me", now);
    expect(summary.totalCents).toBe(4100);
    expect(summary.range.dayCount).toBe(31);
    expect(summary.heatmap.find((d) => d.key === "2026-12-31")?.isToday).toBe(true);
    expect(summarizeInsights(entries, "this-month", now).totalCents).toBe(4100);
  });

  it("Auckland Jan 1: January is current with 1 elapsed day", () => {
    const now = viewerCalendarNow(new Date("2026-12-31T11:30:00Z"), "Pacific/Auckland");
    const selection = parseInsightsSelection(undefined, undefined, now);
    expect(selection).toEqual({ kind: "month", month: "2027-01" });
    const summary = summarizeInsightsRange(entries, selection, { type: "everyone" }, "me", now);
    expect(summary.totalCents).toBe(9900);
    expect(summary.range.dayCount).toBe(1);
  });

  it("legacy summary caps at viewer today so dashboard/API agree with Insights", () => {
    // Denver Dec 18 evening: a Dec 19 (tomorrow-local) expense in the
    // same month is future and must not count yet.
    const withTomorrow = myShareEntries(
      [exp("dec18", "2026-12-18", 2000), exp("dec19", "2026-12-19", 3000)],
      "me",
      "USD",
    );
    const denver = viewerCalendarNow(new Date("2026-12-19T06:35:00Z"), "America/Denver");
    const summary = summarizeInsights(withTomorrow, "this-month", denver);
    expect(summary.totalCents).toBe(2000);
    expect(summary.thisMonthTotalCents).toBe(2000);
    expect(summary.monthlyTrend.at(-1)?.cents).toBe(2000);
    expect(summary.topExpenses.map((e) => e.id)).toEqual(["dec18"]);
    // Auckland is already Dec 19: both count there.
    const auckland = viewerCalendarNow(new Date("2026-12-19T06:35:00Z"), "Pacific/Auckland");
    expect(summarizeInsights(withTomorrow, "this-month", auckland).totalCents).toBe(5000);
  });

  it("future month in the URL clamps to the viewer's current month", () => {
    const now = viewerCalendarNow(new Date("2027-01-01T06:30:00Z"), "America/Denver");
    expect(parseInsightsSelection("month", "2027-01", now)).toEqual({ kind: "month", month: "2026-12" });
  });
});

describe("parseDate calendar strictness", () => {
  it("stores YYYY-MM-DD at UTC midnight", () => {
    expect(parseDate("2026-12-18").toISOString()).toBe("2026-12-18T00:00:00.000Z");
  });
  it("rejects impossible dates instead of rolling over", () => {
    expect(() => parseDate("2026-02-31")).toThrow();
    expect(() => parseDate("2026-13-01")).toThrow();
    expect(() => parseDate("2026-00-10")).toThrow();
  });
  it("rejects datetimes and offsets that would shift the calendar day", () => {
    expect(() => parseDate("2026-12-18T20:00:00-07:00")).toThrow();
    expect(() => parseDate("12/18/2026")).toThrow();
  });
  it("empty defaults to a UTC-midnight calendar date, not an instant", () => {
    const d = parseDate("");
    expect(d.toISOString().slice(11)).toBe("00:00:00.000Z");
  });
});
