import { calendarDateInZone, validTimeZone } from "./viewer-time";

// Push notification rules: pure functions, no database. What each kind
// belongs to, when it may be sent, and what a batch of expense changes
// says. lib/notifications.ts does the reading, queueing and sending.

export type NotificationCategory = "friends" | "payments" | "expenses" | "monthly";

/** Every kind that can wait in the outbox. Security alerts are not here:
 *  they are sent straight away and cannot be turned off. */
export const KIND_CATEGORY = {
  friend_request: "friends",
  friend_accepted: "friends",
  group_invite: "friends",
  group_joined: "friends",
  payment_recorded: "payments",
  payment_reminder: "payments",
  payment_confirmed: "payments",
  payment_rejected: "payments",
  payment_void_requested: "payments",
  payment_void_agreed: "payments",
  payment_void_declined: "payments",
  expense_added: "expenses",
  expense_changed: "expenses",
  expense_deleted: "expenses",
  expense_restored: "expenses",
  monthly_balance: "monthly",
} as const satisfies Record<string, NotificationCategory>;

export type NotificationKind = keyof typeof KIND_CATEGORY;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Expense changes in one group wait this long so they arrive together. */
export const BATCH_DELAY_MS = 30 * MINUTE;
export const REMINDER_DELAY_MS = 3 * DAY;
/** Most non-security pushes one person can get in 24 hours. */
export const DAILY_CAP = 20;
/** Older than this and it is no longer news. */
export const STALE_AFTER_MS = 3 * DAY;

const QUIET_START_HOUR = 22;
const QUIET_END_HOUR = 8;

function hourInZone(instant: Date, zone: string | null): number {
  if (!zone) return instant.getUTCHours();
  const hour = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", hourCycle: "h23" })
    .formatToParts(instant)
    .find((p) => p.type === "hour")?.value;
  return Number(hour);
}

/** 10 pm to 8 am where the person is. */
export function isQuiet(instant: Date, rawZone: string | null | undefined): boolean {
  const hour = hourInZone(instant, validTimeZone(rawZone));
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** The instant itself, or the end of the quiet hours it falls in. Walks in
 *  quarter hours (every real zone offset is a multiple of 15 minutes), so
 *  daylight-saving nights come out right without any offset arithmetic. */
export function nextAllowed(instant: Date, rawZone: string | null | undefined): Date {
  if (!isQuiet(instant, rawZone)) return instant;
  const step = 15 * MINUTE;
  let t = Math.ceil(instant.getTime() / step) * step;
  while (isQuiet(new Date(t), rawZone)) t += step;
  return new Date(t);
}

/** Names and group names are typed by other people and land on a lock
 *  screen: one line, no control characters, and short. */
export function tidy(name: string, max = 40): string {
  const line = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
}

export interface ExpenseChange {
  kind: "expense_added" | "expense_changed" | "expense_deleted" | "expense_restored";
  expenseId: string;
  actorId: string;
  /** Voided right now, whatever happened in between. */
  voided: boolean;
}

/**
 * One line for a batch of expense changes, or null when nothing is left
 * to say. Each expense counts once, by what it amounts to: added and then
 * edited is an addition, added and then deleted is nothing, deleted and
 * then restored is nothing. A restore on its own reads as a change.
 */
export function expenseBatchText(changes: ExpenseChange[], nameOf: (id: string) => string): string | null {
  const byExpense = new Map<string, ExpenseChange[]>();
  for (const c of changes) byExpense.set(c.expenseId, [...(byExpense.get(c.expenseId) ?? []), c]);

  const totals = { added: 0, changed: 0, deleted: 0 };
  const actors = new Set<string>();
  for (const list of byExpense.values()) {
    const added = list.find((c) => c.kind === "expense_added");
    const last = list[list.length - 1];
    let shown: ExpenseChange | undefined;
    if (added) {
      if (last.voided) continue;
      totals.added += 1;
      shown = added;
    } else if (last.voided) {
      totals.deleted += 1;
      shown = list.findLast((c) => c.kind === "expense_deleted") ?? last;
    } else {
      shown = list.findLast((c) => c.kind === "expense_changed");
      if (!shown && !list.some((c) => c.kind === "expense_deleted")) shown = last;
      if (!shown) continue;
      totals.changed += 1;
    }
    actors.add(shown.actorId);
  }

  const parts: string[] = [];
  const count = (n: number) => (parts.length > 0 ? `${n}` : n === 1 ? "an expense" : `${n} expenses`);
  if (totals.added) parts.push(`added ${count(totals.added)}`);
  if (totals.changed) parts.push(`changed ${count(totals.changed)}`);
  if (totals.deleted) parts.push(`deleted ${count(totals.deleted)}`);
  if (parts.length === 0) return null;
  const what = parts.length === 3 ? `${parts[0]}, ${parts[1]} and ${parts[2]}` : parts.join(" and ");
  return `${people([...actors], nameOf)} ${what}`;
}

/** "Sam", "Sam and Maya", "Sam and 2 others". */
export function people(ids: string[], nameOf: (id: string) => string): string {
  if (ids.length === 1) return nameOf(ids[0]);
  if (ids.length === 2) return `${nameOf(ids[0])} and ${nameOf(ids[1])}`;
  return `${nameOf(ids[0])} and ${ids.length - 1} others`;
}

/** The month to announce ("2027-01") during a person's first three days of
 *  it, else null. Three days, so a missed daily run is not a missed month. */
export function monthlyKey(now: Date, rawZone: string | null | undefined): string | null {
  const { year, month, day } = calendarDateInZone(now, validTimeZone(rawZone));
  return day <= 3 ? `monthly:${year}-${String(month).padStart(2, "0")}` : null;
}
