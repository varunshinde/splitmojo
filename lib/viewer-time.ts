// Viewer timezone handling (#146 item 11, #215 class).
//
// The model, matching how similar apps treat dates:
// - An expense date is a timezone-free CALENDAR date. It is stored at
//   UTC midnight and displayed/bucketed as that calendar date for
//   every viewer; it never shifts because someone opened the page in
//   another zone.
// - Instants (created/joined/voided/activity) are stored in UTC and
//   displayed in the viewer's zone (components/LocalDate.tsx).
// - The only zone-dependent input to bucketing is "today": which
//   calendar day/month it is for this viewer right now. The browser
//   reports its IANA zone (Intl) in a cookie; the server validates it
//   and derives the viewer's calendar date. No offset is ever stored
//   (offsets go stale across DST and travel), and no zone is stored
//   on the account — the cookie is per-device, so travel just works.
//
// All range/bucket math then runs in calendar-date space, where
// UTC-midnight values are abstract dates. DST never enters the
// arithmetic; Intl handles the single instant -> local-date step.

export const TIME_ZONE_COOKIE = "sm_tz";

/** Validate an untrusted IANA zone name (cookie/header). Null = UTC. */
export function validTimeZone(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 64) return null;
  try {
    // Throws RangeError for anything that is not a real IANA zone.
    return new Intl.DateTimeFormat("en-US", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export interface CalendarDate {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
}

/** The calendar date an instant falls on in the given zone. */
export function calendarDateInZone(instant: Date, timeZone: string | null): CalendarDate {
  if (!timeZone) {
    return { year: instant.getUTCFullYear(), month: instant.getUTCMonth() + 1, day: instant.getUTCDate() };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

/**
 * "Now" as a calendar date for the viewer, encoded at UTC noon so
 * every getUTC* read in the insights/group calendar math yields the
 * viewer's local year/month/day. This is NOT an instant: never
 * compare it against createdAt-style timestamps, only against
 * calendar dates (expense dates) and other calendar values.
 * An absent/invalid zone falls back to the UTC calendar date.
 */
export function viewerCalendarNow(now: Date, rawTimeZone: string | null | undefined): Date {
  const { year, month, day } = calendarDateInZone(now, validTimeZone(rawTimeZone));
  return new Date(Date.UTC(year, month - 1, day, 12));
}

/** YYYY-MM-DD for a calendar date. */
export function calendarDateKey(date: CalendarDate): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

/**
 * Month bucket ({year, month 1-12}) an instant belongs to for a
 * viewer — for ledger grouping where settlement instants sit beside
 * expense calendar dates: expenses group by their calendar month,
 * settlements by the viewer's local month of the instant.
 */
export function instantYearMonth(instant: Date, rawTimeZone: string | null | undefined): { year: number; month: number } {
  const { year, month } = calendarDateInZone(instant, validTimeZone(rawTimeZone));
  return { year, month };
}
