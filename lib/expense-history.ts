import { formatMoney } from "./format";

// Anyone on an expense can edit it, so every change says who made it and
// what it touched. Activity rows hold ids and figures only (R1); the
// wording is built here when a row is shown.

export interface ExpenseSnapshot {
  description: string;
  amountInCents: number;
  currency: string;
  category: string;
  date: Date;
  notes: string | null;
  paidById: string;
  splitMode: string | null;
  splits: { userId: string; amountOwedInCents: number }[];
  items: { description: string; amountInCents: number; assignedToUserIds: string[] }[];
  charges: { kind: string; label: string; amountInCents: number; allocation: string; selectedUserIds?: string[] }[];
}

const FIELDS = ["description", "amount", "payer", "people", "split", "items", "charges", "date", "category", "notes"] as const;
export type ChangedField = (typeof FIELDS)[number];

const WORDS: Record<ChangedField, string> = {
  description: "the description",
  amount: "the amount",
  payer: "who paid",
  people: "who it's split between",
  split: "how it's split",
  items: "the items",
  charges: "the tax, tip or fees",
  date: "the date",
  category: "the category",
  notes: "the notes",
};

const itemKey = (i: ExpenseSnapshot["items"][number]) => JSON.stringify([i.description, i.amountInCents, [...i.assignedToUserIds].sort()]);
const chargeKey = (c: ExpenseSnapshot["charges"][number]) =>
  JSON.stringify([c.kind, c.label, c.amountInCents, c.allocation, [...(c.selectedUserIds ?? [])].sort()]);
const list = (keys: string[]) => JSON.stringify(keys);
// The unaccounted line is the remainder the ledger works out from the
// total. It moves with the amount; nobody typed it.
const typedCharges = (e: ExpenseSnapshot) => list(e.charges.filter((c) => c.kind !== "unaccounted").map(chargeKey));

/** What an edit changed, as it is stored with the activity line. */
export function expenseChanges(before: ExpenseSnapshot, after: ExpenseSnapshot) {
  const people = (e: ExpenseSnapshot) => list(e.splits.map((s) => s.userId).sort());
  const amount = before.amountInCents !== after.amountInCents || before.currency !== after.currency;
  const samePeople = people(before) === people(after);
  const items = list(before.items.map(itemKey)) !== list(after.items.map(itemKey));
  const charges = typedCharges(before) !== typedCharges(after);
  // A new total, item or person moves everyone's share by itself; the
  // split only counts as changed when somebody changed the split.
  const owed = (e: ExpenseSnapshot) => new Map(e.splits.map((s) => [s.userId, s.amountOwedInCents]));
  const old = owed(before);
  const shares = after.splits.some((s) => old.get(s.userId) !== s.amountOwedInCents);
  const mode = before.splitMode !== null && before.splitMode !== after.splitMode;
  const is: Record<ChangedField, boolean> = {
    description: before.description !== after.description,
    amount,
    payer: before.paidById !== after.paidById,
    people: !samePeople,
    split: mode || (shares && samePeople && !amount && !items && !charges),
    items,
    charges,
    date: before.date.toISOString().slice(0, 10) !== after.date.toISOString().slice(0, 10),
    category: before.category !== after.category,
    notes: (before.notes ?? "") !== (after.notes ?? ""),
  };
  return {
    changed: FIELDS.filter((f) => is[f]),
    ...(amount
      ? {
          from: { amountInCents: before.amountInCents, currency: before.currency },
          to: { amountInCents: after.amountInCents, currency: after.currency },
        }
      : {}),
  };
}

const isMoney = (v: unknown): v is { amountInCents: number; currency: string } =>
  !!v && typeof v === "object" && typeof (v as { amountInCents?: unknown }).amountInCents === "number" && typeof (v as { currency?: unknown }).currency === "string";

function sentence(parts: string[]): string {
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "the amount (USD 10.00 to USD 12.00) and who paid", or "" for rows
 *  written before changes were recorded. */
export function changedWords(data: unknown): string {
  const d = (data ?? {}) as { changed?: unknown; from?: unknown; to?: unknown };
  const changed = Array.isArray(d.changed) ? FIELDS.filter((f) => (d.changed as unknown[]).includes(f)) : [];
  return sentence(
    changed.map((f) =>
      f === "amount" && isMoney(d.from) && isMoney(d.to)
        ? `${WORDS.amount} (${formatMoney(d.from.amountInCents, d.from.currency)} to ${formatMoney(d.to.amountInCents, d.to.currency)})`
        : WORDS[f],
    ),
  );
}

/** Changes that move nobody's share yet: kept for the expense's own
 *  history and left out of the group's feed. */
export const QUIET_TYPES = ["expense_item_added", "expense_item_removed", "expense_items_scanned"];

export const HISTORY_TYPES = [
  "expense_added",
  "expense_edited",
  "expense_itemized",
  "expense_tip_added",
  "expense_receipt_added",
  ...QUIET_TYPES,
  "expense_moved",
  "expense_voided",
  "expense_restored",
];

/** One line of an expense's own history, to follow the person's name. */
export function historyWords(row: { type: string; data: unknown }): string {
  switch (row.type) {
    case "expense_added":
      return "added this expense";
    case "expense_edited":
      return `changed ${changedWords(row.data) || "this expense"}`;
    case "expense_itemized":
      return "split it by the receipt items";
    case "expense_tip_added":
      return (row.data as { replaced?: unknown } | null)?.replaced ? "replaced the tip" : "added a tip";
    case "expense_receipt_added":
      return "added a receipt photo";
    case "expense_item_added":
      return `added the item "${String((row.data as { item?: unknown } | null)?.item ?? "")}"`;
    case "expense_item_removed":
      return `removed the item "${String((row.data as { item?: unknown } | null)?.item ?? "")}"`;
    case "expense_items_scanned":
      return "added items from a receipt scan";
    case "expense_moved":
      return (row.data as { to?: unknown } | null)?.to === "group" ? "moved this expense into the group" : "moved this expense to another friend";
    case "expense_voided":
      return "deleted this expense";
    case "expense_restored":
      return "restored this expense";
    default:
      return "changed this expense";
  }
}
