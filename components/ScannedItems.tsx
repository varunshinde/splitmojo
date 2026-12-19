"use client";

import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { Input, Label } from "./ui/ui";
import { formatMoney } from "@/lib/format";
import { itemizedSplits } from "@/lib/splits";
import { amountStep, minorPerMajor, minorToInputText } from "@/lib/currency";
import { tryParseAmountCents } from "@/lib/validate";
import type { PickerPerson } from "./ParticipantPicker";

/* Scanned line items, individually editable in the expense form.
   Each item can be assigned to a subset of the selected participants
   (no one ticked = everyone shares it, matching the receipt page's
   itemization model). With "Split by these items" on, the items drive
   the split and the un-itemized remainder (tax/tip) splits equally —
   the same math the receipt page applies after the fact, now up front
   where the user can see and fix it before saving. */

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
  useItemSplit,
  onUseItemSplitChange,
}: {
  items: ScanItemDraft[];
  onItemsChange: (items: ScanItemDraft[]) => void;
  /** Currently selected split participants (assignment choices). */
  participants: PickerPerson[];
  totalCents: number | null;
  currency: string;
  useItemSplit: boolean;
  onUseItemSplitChange: (value: boolean) => void;
}) {
  const participantIds = participants.map((p) => p.id);
  const valid = validScanItems(items, currency);
  const itemsSum = valid.reduce((sum, item) => sum + scanItemCents(item, currency), 0);
  const overTotal = totalCents !== null && itemsSum > totalCents;
  const remainder = totalCents !== null ? totalCents - itemsSum : null;

  let preview: { userId: string; amountOwedInCents: number }[] | null = null;
  if (useItemSplit && totalCents !== null && totalCents > 0 && valid.length > 0 && !overTotal && participantIds.length > 0) {
    try {
      preview = itemizedSplits(
        totalCents,
        valid.map((item) => ({
          amountInCents: scanItemCents(item, currency),
          assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
        })),
        participantIds,
      );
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
        <Label>Items from the receipt</Label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-ink md:min-h-0">
          <input
            type="checkbox"
            checked={useItemSplit}
            onChange={(e) => onUseItemSplitChange(e.target.checked)}
            className="h-5 w-5 accent-[#1cc29f]"
          />
          Split by these items
        </label>
      </div>
      <p className="mb-2 text-xs text-neutral-500">
        Fix anything the scan misread. Tick who had each item — nobody ticked means everyone shares it.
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
      <p aria-live="polite" className={clsx("mt-1 text-sm", overTotal ? "font-medium text-owe" : "text-neutral-500")}>
        {valid.length === 0
          ? useItemSplit
            ? "No items yet. Add at least one item, or turn off “Split by these items”."
            : "No items yet. Add an item if you want to split by items."
          : totalCents === null
            ? `Items add up to ${formatMoney(itemsSum, currency)}. Enter the expense total above to reconcile.`
            : overTotal
              ? `Items add up to ${formatMoney(itemsSum, currency)} — more than the ${formatMoney(totalCents, currency)} total. Fix an amount or raise the total.`
              : remainder !== null && remainder > 0
                ? `Items ${formatMoney(itemsSum, currency)} of ${formatMoney(totalCents, currency)} — the remaining ${formatMoney(remainder, currency)} (tax/tip) splits equally.`
                : `Items add up to the full ${formatMoney(totalCents, currency)} total.`}
      </p>
      {useItemSplit && preview && (
        <div className="mt-2 divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white px-3">
          {preview.map((share) => (
            <div key={share.userId} className="flex min-h-11 items-center gap-3 py-2">
              <Avatar name={nameOf(share.userId)} seed={participants.find((p) => p.id === share.userId)?.email} size="sm" />
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{nameOf(share.userId)}</span>
              <span className="shrink-0 text-sm text-neutral-500">owes</span>
              <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(share.amountOwedInCents, currency)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Validation message when item splitting is on but can't produce a
 *  split yet; null when it can (or when item splitting is off). */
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
  if (valid.length === 0) return "Add at least one item, or turn off “Split by these items”.";
  if (participantCount === 0) return "Choose who is splitting this expense above.";
  if (totalCents === null) return "Enter the expense total above.";
  if (totalCents <= 0) return "Amount must be more than zero.";
  const sum = valid.reduce((s, item) => s + scanItemCents(item, currency), 0);
  if (sum > totalCents) return "Items add up to more than the total — fix an amount or raise the total.";
  return null;
}
