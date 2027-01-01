"use client";

import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { Input, Label } from "./ui/ui";
import { formatMoney } from "@/lib/format";
import { composeSplit, type ChargeInput } from "@/lib/composition";
import { amountStep, minorPerMajor, minorToInputText } from "@/lib/currency";
import { tryParseAmountCents } from "@/lib/validate";
import type { PickerPerson } from "./ParticipantPicker";

/* Scanned (or manually entered) line items, individually editable in
   the expense form. Each item can be assigned to a subset of the
   selected participants (no one ticked = everyone shares it). Items
   are one split mode among five (#360): they stay attached as
   evidence in every mode, and in Items mode tax/tip follow what each
   person ordered. Items over the total are no longer a dead end —
   the composition section offers the resolutions. */

export interface ScanItemDraft {
  key: string;
  description: string;
  /** Amount as typed, in major units ("12.50"). */
  amount: string;
  /** Empty = everyone selected shares this item. */
  assignedIds: string[];
}

/** Item amount in the expense currency's minor units (#185); 0 when
 *  the typed text is not a valid amount in that currency. */
export function scanItemCents(item: ScanItemDraft, currency = "USD"): number {
  return tryParseAmountCents(item.amount, currency) ?? 0;
}

export function validScanItems(items: ScanItemDraft[], currency = "USD"): ScanItemDraft[] {
  return items.filter((item) => item.description.trim().length >= 2 && scanItemCents(item, currency) > 0);
}

/** OCR amounts arrive as major units x100 regardless of currency;
 *  convert to the expense currency's minor units (JPY: x1). */
export function scanMinorFromOcr(amountInCents: number, currency: string): number {
  return Math.round((amountInCents / 100) * minorPerMajor(currency));
}

let draftCounter = 0;
export function newScanItemDraft(description = "", amountInCents = 0, currency = "USD"): ScanItemDraft {
  draftCounter += 1;
  const minor = scanMinorFromOcr(amountInCents, currency);
  return {
    key: `item-${draftCounter}-${description.slice(0, 12)}`,
    description,
    amount: minor > 0 ? minorToInputText(minor, currency) : "",
    assignedIds: [],
  };
}

export function ScannedItems({
  items,
  onItemsChange,
  participants,
  totalCents,
  currency,
  charges = [],
  showPreview = true,
}: {
  items: ScanItemDraft[];
  onItemsChange: (items: ScanItemDraft[]) => void;
  /** Currently selected split participants (assignment choices). */
  participants: PickerPerson[];
  totalCents: number | null;
  currency: string;
  /** Charge lines, so the preview matches the composed split. */
  charges?: ChargeInput[];
  showPreview?: boolean;
}) {
  const participantIds = participants.map((p) => p.id);
  const valid = validScanItems(items, currency);
  const itemsSum = valid.reduce((sum, item) => sum + scanItemCents(item, currency), 0);
  const remainder = totalCents !== null ? totalCents - itemsSum : null;

  let preview: { userId: string; amountOwedInCents: number; breakdown?: { itemsInCents: number } }[] | null = null;
  if (showPreview && totalCents !== null && totalCents > 0 && valid.length > 0 && participantIds.length > 0) {
    try {
      preview = composeSplit({
        totalInCents: totalCents,
        mode: "items",
        participantIds,
        items: valid.map((item) => ({
          amountInCents: scanItemCents(item, currency),
          assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
        })),
        charges,
      }).splits;
    } catch {
      preview = null;
    }
  }
  const nameOf = (id: string) => participants.find((p) => p.id === id)?.name ?? "Someone";

  function updateItem(key: string, patch: Partial<ScanItemDraft>) {
    onItemsChange(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  function toggleAssignee(item: ScanItemDraft, userId: string) {
    const current = item.assignedIds.filter((id) => participantIds.includes(id));
    const next = current.includes(userId)
      ? current.filter((id) => id !== userId)
      : [...current, userId];
    updateItem(item.key, { assignedIds: next });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>Items</Label>
      </div>
      <p className="mb-2 text-xs text-neutral-500">
        Fix anything the scan misread. Tick who had each item — nobody ticked means everyone shares it.
        Items stay saved whichever split mode you pick.
      </p>
      <div className="space-y-2">
        {items.map((item) => {
          const assigned = item.assignedIds.filter((id) => participantIds.includes(id));
          return (
            <div key={item.key} className="rounded-xl border border-neutral-200 bg-white p-2.5">
              <div className="flex items-center gap-2">
                <Input
                  value={item.description}
                  onChange={(e) => updateItem(item.key, { description: e.target.value })}
                  maxLength={200}
                  placeholder="Item name"
                  aria-label="Item description"
                  className="min-w-0 flex-1"
                />
                <Input
                  value={item.amount}
                  onChange={(e) => updateItem(item.key, { amount: e.target.value })}
                  type="number"
                  inputMode="decimal"
                  step={amountStep(currency)}
                  min="0"
                  placeholder={minorToInputText(0, currency)}
                  aria-label={`Amount for ${item.description.trim() || "item"}`}
                  className="w-24 shrink-0 text-right tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => onItemsChange(items.filter((i) => i.key !== item.key))}
                  aria-label={`Remove ${item.description || "item"}`}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-neutral-400 transition duration-150 hover:bg-red-50 hover:text-red-700 active:scale-95 md:min-h-9 md:min-w-9"
                >
                  <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Who had ${item.description || "this item"}`}>
                <button
                  type="button"
                  aria-pressed={assigned.length === 0}
                  onClick={() => updateItem(item.key, { assignedIds: [] })}
                  className={clsx(
                    "inline-flex min-h-9 items-center rounded-full px-3 text-xs font-semibold transition duration-150 active:scale-95",
                    assigned.length === 0 ? "bg-brand text-onbrand" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200",
                  )}
                >
                  Everyone
                </button>
                {participants.map((person) => {
                  const active = assigned.includes(person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleAssignee(item, person.id)}
                      className={clsx(
                        "inline-flex min-h-9 items-center gap-1.5 rounded-full py-1 pl-1 pr-3 text-xs font-semibold transition duration-150 active:scale-95",
                        active ? "bg-brand text-onbrand" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200",
                      )}
                    >
                      <Avatar name={person.name} seed={person.email} size="sm" />
                      {person.name}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={() => onItemsChange([...items, newScanItemDraft()])}
        className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.98] md:min-h-9"
      >
        <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add item
      </button>
      <p aria-live="polite" className="mt-1 text-sm text-neutral-500">
        {valid.length === 0
          ? "No items yet — add them above, scan a receipt, or pick another split mode."
          : totalCents === null
            ? `Items add up to ${formatMoney(itemsSum, currency)}. Enter the final total above to reconcile.`
            : remainder !== null && remainder < 0
              ? `Items add up to ${formatMoney(itemsSum, currency)} — ${formatMoney(-remainder, currency)} more than the ${formatMoney(totalCents, currency)} total. The tax/tip section below offers fixes; nothing is blocked.`
              : remainder !== null && remainder > 0
                ? `Items ${formatMoney(itemsSum, currency)} of ${formatMoney(totalCents, currency)} — tax, tip and fees below explain the rest.`
                : `Items add up to the full ${formatMoney(totalCents, currency)} total.`}
      </p>
      {showPreview && preview && (
        <div className="mt-2 divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white px-3">
          {preview.map((share) => (
            <div key={share.userId} className="flex min-h-11 items-center gap-3 py-2">
              <Avatar name={nameOf(share.userId)} seed={participants.find((p) => p.id === share.userId)?.email} size="sm" />
              <span className="min-w-0 flex-1 truncate font-medium text-ink">
                {nameOf(share.userId)}
                {share.breakdown && share.breakdown.itemsInCents === 0 && (
                  <span className="ml-1.5 text-xs font-normal text-neutral-400">No items — $0 tax/tip</span>
                )}
              </span>
              <span className="shrink-0 text-sm text-neutral-500">owes</span>
              <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(share.amountOwedInCents, currency)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Validation message when Items mode can't produce a split yet.
 *  Items over the total are NOT an error (#360): the composition
 *  section offers update-total / discount / keep-difference. */
export function scanItemsError({
  items,
  totalCents,
  participantCount,
  currency = "USD",
}: {
  items: ScanItemDraft[];
  totalCents: number | null;
  participantCount: number;
  currency?: string;
}): string | null {
  const valid = validScanItems(items, currency);
  if (valid.length === 0) return "Add at least one item, or choose another split mode.";
  if (participantCount === 0) return "Choose who is splitting this expense above.";
  if (totalCents === null) return "Enter the final total above.";
  if (totalCents <= 0) return "Amount must be more than zero.";
  return null;
}
