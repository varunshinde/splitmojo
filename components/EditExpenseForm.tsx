"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { editExpenseForm } from "@/app/actions";
import { CategorySelect } from "./CategorySelect";
import { CurrencySelect } from "./CurrencySelect";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { SplitModePicker, SplitParticipantRows, splitValidationError, type SplitMode } from "./SplitControls";
import { buttonClass, Input, Label, selectClass } from "./ui/ui";
import { SubmitButton } from "./SubmitButton";
import { amountStep, minorToInputText } from "@/lib/currency";
import { amountParseError, tryParseAmountCents } from "@/lib/validate";
import { localToday } from "@/lib/local-date";
import { formatMoney } from "@/lib/format";
import { composeSplit, splitDeltas } from "@/lib/composition";
import { IdempotencyKeyField } from "./IdempotencyKeyField";
import {
  ScannedItems, newScanItemDraft, scanItemCents, scanItemsError,
  validScanItems, type ScanItemDraft,
} from "./ScannedItems";
import {
  CompositionSection, chargeDraftsFromStored, newChargeDraft,
  validChargeDrafts, type ChargeDraft,
} from "./BillComposition";

export interface EditExpenseItem {
  description: string;
  amountInCents: number;
  assignedToUserIds: string[];
}
export interface EditExpenseCharge {
  kind: string;
  label: string;
  amountInCents: number;
  allocation: string;
  selectedUserIds: string[];
  source: string;
}

export interface EditExpensePerson {
  id: string;
  name: string;
  email?: string;
  /** Set for someone who has not accepted their invitation yet. */
  note?: string;
}

function percentageDefaults(
  participantIds: string[],
  splitByUser: Record<string, number>,
  amountCents: number,
): Record<string, string> {
  if (amountCents <= 0 || participantIds.length === 0) return {};
  const exact = participantIds.map((id) => ((splitByUser[id] ?? 0) / amountCents) * 100);
  const rounded = exact.map(Math.floor);
  let remainder = 100 - rounded.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order) {
    if (remainder <= 0) break;
    rounded[index] += 1;
    remainder -= 1;
  }
  return Object.fromEntries(participantIds.map((id, index) => [id, String(rounded[index])]));
}

export function EditExpenseForm({
  expense,
  people,
  partyIds,
  splitByUser,
  defaultMode,
  hasItems,
  backHref,
  meId,
  initialItems = [],
  initialCharges = [],
  splitMode = null,
  splitValues = null,
  version = 1,
  settlementsExist = false,
}: {
  expense: {
    id: string;
    description: string;
    amountInCents: number;
    currency: string;
    category: string;
    dateISO: string;
    notes: string | null;
    paidById: string;
  };
  people: EditExpensePerson[];
  partyIds: string[];
  splitByUser: Record<string, number>;
  defaultMode: SplitMode;
  hasItems: boolean;
  backHref: string;
  meId: string;
  initialItems?: EditExpenseItem[];
  initialCharges?: EditExpenseCharge[];
  splitMode?: string | null;
  splitValues?: Record<string, number> | null;
  version?: number;
  settlementsExist?: boolean;
}) {
  const [description, setDescription] = useState(expense.description);
  const [date, setDate] = useState(expense.dateISO);
  const [amount, setAmount] = useState(minorToInputText(expense.amountInCents, expense.currency));
  const [currency, setCurrency] = useState(expense.currency);
  const [paidById, setPaidById] = useState(expense.paidById);
  const [participantIds, setParticipantIds] = useState<string[]>(partyIds);
  const [mode, setMode] = useState<SplitMode>(
    (splitMode as SplitMode | null) ?? (hasItems ? "items" : defaultMode),
  );
  const [exactValues, setExactValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(splitByUser).map(([id, cents]) => [id, minorToInputText(cents, expense.currency)])),
  );
  const [percentageValues, setPercentageValues] = useState<Record<string, string>>(() =>
    splitMode === "percentage" && splitValues
      ? Object.fromEntries(Object.entries(splitValues).map(([id, v]) => [id, String(v)]))
      : percentageDefaults(partyIds, splitByUser, expense.amountInCents),
  );
  const [shareValues, setShareValues] = useState<Record<string, string>>(() =>
    splitMode === "shares" && splitValues
      ? Object.fromEntries(Object.entries(splitValues).map(([id, v]) => [id, String(v)]))
      : {},
  );
  // #360: items, charges and mode edit in this one surface. A legacy
  // itemized expense with no charge rows shows its equal remainder as
  // an explicit legacy charge, so balances only move when the user
  // actually changes something.
  const [scanItems, setScanItems] = useState<ScanItemDraft[]>(() =>
    initialItems.map((item) => ({
      ...newScanItemDraft(item.description, 0, expense.currency),
      amount: minorToInputText(item.amountInCents, expense.currency),
      assignedIds: item.assignedToUserIds,
    })),
  );
  const [charges, setCharges] = useState<ChargeDraft[]>(() => {
    if (initialCharges.length > 0) return chargeDraftsFromStored(initialCharges, expense.currency);
    const itemsTotal = initialItems.reduce((a, it) => a + it.amountInCents, 0);
    const remainder = expense.amountInCents - itemsTotal;
    if (initialItems.length > 0 && remainder !== 0) {
      return [{
        ...newChargeDraft("unaccounted", "Tax, tip and extras", 0, expense.currency, "legacy", "equal"),
        amount: minorToInputText(Math.abs(remainder), expense.currency),
        negative: remainder < 0,
      }];
    }
    return [];
  });
  const [showItems, setShowItems] = useState(true);
  const [saving, startSaving] = useTransition();

  const pickerPeople: PickerPerson[] = useMemo(
    () => people.map((person) => ({ ...person, name: person.id === meId ? "You" : person.name })),
    [people, meId],
  );
  const amountCents = tryParseAmountCents(amount, currency);
  const values = mode === "exact" ? exactValues : mode === "percentage" ? percentageValues : shareValues;
  const setValues = mode === "exact" ? setExactValues : mode === "percentage" ? setPercentageValues : setShareValues;
  const amountError = amountParseError(amount, currency);
  const validationError = amountError ?? (mode === "items"
    ? scanItemsError({ items: scanItems, totalCents: amountCents, participantCount: participantIds.length, currency })
    : splitValidationError({ amountCents, mode, participantIds, values, currency }));
  const itemsSubtotalCents = validScanItems(scanItems, currency)
    .reduce((sum, item) => sum + scanItemCents(item, currency), 0);

  function rememberedValues() {
    const exact: Record<string, number> = {};
    const percentage: Record<string, number> = {};
    const shares: Record<string, number> = {};
    for (const id of participantIds) {
      exact[id] = tryParseAmountCents(exactValues[id] ?? "", currency) ?? 0;
      percentage[id] = Math.trunc(Number(percentageValues[id]) || 0);
      shares[id] = shareValues[id] === undefined ? 1 : Math.trunc(Number(shareValues[id]) || 0);
    }
    return { exact, percentage, shares };
  }

  // Live per-person delta preview: what this edit would change,
  // before confirming — essential once settlements already exist.
  const deltas = (() => {
    if (amountCents === null || amountCents <= 0 || participantIds.length === 0) return [];
    try {
      const remembered = rememberedValues();
      const preview = composeSplit({
        totalInCents: amountCents, mode, participantIds,
        values: mode === "exact" ? remembered.exact : mode === "percentage" ? remembered.percentage : remembered.shares,
        shareWeights: remembered.shares,
        items: validScanItems(scanItems, currency).map((item) => ({
          amountInCents: scanItemCents(item, currency),
          assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
        })),
        charges: validChargeDrafts(charges, currency),
      });
      return splitDeltas(
        Object.entries(splitByUser).map(([userId, amountOwedInCents]) => ({ userId, amountOwedInCents })),
        preview.splits,
      ).filter((d) => d.deltaInCents !== 0);
    } catch {
      return [];
    }
  })();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set("composition", "1");
    formData.set("baseVersion", String(version));
    formData.set("scannedItems", JSON.stringify(validScanItems(scanItems, currency).map((item) => ({
      description: item.description.trim(),
      amountInCents: scanItemCents(item, currency),
      assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
    }))));
    formData.set("charges", JSON.stringify(validChargeDrafts(charges, currency)));
    formData.set("splitValuesAll", JSON.stringify(rememberedValues()));
    startSaving(async () => {
      await editExpenseForm(formData);
    });
  }
  // #341/#343: same gating as add-expense. A newly chosen future date
  // blocks with a reason; an expense that already sits in the future
  // stays editable (its date is history, not a fresh typo).
  const descriptionMissing = description.trim() === "";
  const amountMissing = amount.trim() === "";
  const missingHint = descriptionMissing && amountMissing
    ? "Add a description and an amount to save."
    : descriptionMissing
      ? "Add a description to save."
      : amountMissing
        ? "Add an amount to save."
        : null;
  const today = localToday();
  const futureDateChosen = date !== "" && date > today && date !== expense.dateISO;
  const saveHint = futureDateChosen ? "Date can't be in the future." : missingHint;

  return (
    <form action={editExpenseForm} onSubmit={handleSubmit} className="space-y-4">
      <input type="hidden" name="expenseId" value={expense.id} />
      <input type="hidden" name="composition" value="1" />
      <input type="hidden" name="baseVersion" value={version} />
      <IdempotencyKeyField />
      <div>
        <Label htmlFor="edit-description">Description</Label>
        <Input id="edit-description" name="description" required maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} aria-invalid={descriptionMissing && !amountMissing || undefined} aria-describedby={missingHint ? "edit-save-hint" : undefined} />
      </div>
      <div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
        <div>
          <Label htmlFor="edit-amount">Final total</Label>
          <Input
            id="edit-amount"
            name="amount"
            type="number"
            inputMode="decimal"
            step={amountStep(currency)}
            min={amountStep(currency)}
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="text-right tabular-nums"
            aria-invalid={!!amountError || undefined}
            aria-describedby={amountError ? "edit-amount-error" : undefined}
          />
        </div>
        <div>
          <Label htmlFor="edit-currency">Currency</Label>
          <CurrencySelect id="edit-currency" name="currency" value={currency} onChange={setCurrency} align="right" />
        </div>
      </div>
      {amountError && <p id="edit-amount-error" aria-live="polite" className="mt-1.5 text-sm font-medium text-owe">{amountError}</p>}
      </div>
      <div>
        <Label htmlFor="edit-category">Category</Label>
        <CategorySelect id="edit-category" defaultValue={expense.category} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="edit-date">Date</Label>
          <Input id="edit-date" name="date" type="date" max={expense.dateISO > today ? expense.dateISO : today} value={date} onChange={(event) => setDate(event.target.value)} aria-invalid={futureDateChosen || undefined} />
        </div>
        <div>
          <Label htmlFor="edit-notes">Notes</Label>
          <Input id="edit-notes" name="notes" defaultValue={expense.notes ?? ""} />
        </div>
      </div>
      <div>
        <Label htmlFor="edit-paid-by">Paid by</Label>
        <select
          id="edit-paid-by"
          name="paidById"
          className={`${selectClass} w-full`}
          value={paidById}
          onChange={(event) => setPaidById(event.target.value)}
        >
          {people.filter((person) => !person.note || person.id === paidById || participantIds.includes(person.id)).map((person) => (
            <option key={person.id} value={person.id}>
              {person.id === meId ? "You" : person.name}{person.note ? ` (${person.note})` : ""}
            </option>
          ))}
        </select>
      </div>

      <ParticipantPicker
        label="Split between"
        people={pickerPeople}
        selectedIds={participantIds}
        onChange={setParticipantIds}
        name="participantIds"
        placeholder="Select people"
      />
      <SplitModePicker mode={mode} onChange={setMode} />
      {scanItems.length === 0 ? (
        <button
          type="button"
          onClick={() => { setScanItems([newScanItemDraft()]); setMode("items"); setShowItems(true); }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          Add items manually
        </button>
      ) : mode !== "items" && !showItems ? (
        <button
          type="button"
          onClick={() => setShowItems(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-neutral-600 transition duration-150 hover:bg-neutral-100 active:scale-[0.98] md:min-h-9"
        >
          {validScanItems(scanItems, currency).length} items · view
        </button>
      ) : (
        <ScannedItems
          items={scanItems}
          onItemsChange={setScanItems}
          participants={pickerPeople.filter((person) => participantIds.includes(person.id))}
          totalCents={amountCents}
          currency={currency || expense.currency}
          charges={validChargeDrafts(charges, currency)}
          showPreview={mode === "items"}
        />
      )}
      <CompositionSection
        charges={charges}
        onChargesChange={setCharges}
        itemsSubtotalCents={itemsSubtotalCents}
        totalCents={amountCents}
        onTotalDelta={(delta) => setAmount(minorToInputText(Math.max((amountCents ?? 0) + delta, 0), currency))}
        onSetTotal={(total) => setAmount(minorToInputText(total, currency))}
        currency={currency || expense.currency}
        mode={mode}
        participants={pickerPeople.filter((person) => participantIds.includes(person.id))}
        existingTipCents={initialCharges.filter((c) => c.kind === "tip").reduce((sum, c) => sum + c.amountInCents, 0)}
      />
      {mode !== "items" && (
        <SplitParticipantRows
          people={pickerPeople}
          selectedIds={participantIds}
          mode={mode}
          amountCents={amountCents}
          currency={currency || expense.currency}
          values={values}
          onValuesChange={setValues}
          payerId={paidById}
          meId={meId}
          composition={{
            items: validScanItems(scanItems, currency).map((item) => ({
              amountInCents: scanItemCents(item, currency),
              assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
            })),
            charges: validChargeDrafts(charges, currency),
            rememberedValues: rememberedValues(),
          }}
        />
      )}
      {deltas.length > 0 && (
        <div className="rounded-xl bg-neutral-50 px-3 py-2 text-sm" aria-live="polite">
          <p className="font-semibold text-ink">What changes</p>
          {settlementsExist && (
            <p className="text-amber-800">
              Settlements already exist with these people. Saving updates what everyone owes; settled amounts are not rewritten.
            </p>
          )}
          <ul className="mt-1 space-y-0.5">
            {deltas.map((d) => (
              <li key={d.userId} className="flex justify-between gap-3">
                <span>{d.userId === meId ? "You" : people.find((person) => person.id === d.userId)?.name ?? "Someone"}</span>
                <span className="tabular-nums">
                  {formatMoney(d.beforeInCents, currency)} → {formatMoney(d.afterInCents, currency)}
                  {" "}({d.deltaInCents > 0 ? "+" : ""}{formatMoney(d.deltaInCents, currency)})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 flex gap-2 rounded-2xl bg-white/95 p-2 shadow-lg ring-1 ring-neutral-200 backdrop-blur md:static md:bg-transparent md:p-0 md:shadow-none md:ring-0">
        <SubmitButton pendingLabel="Saving…" disabled={saving || !!validationError || !!saveHint} className="min-h-12 flex-1 md:min-h-11 md:flex-none">
          {saving ? "Saving…" : "Save changes"}
        </SubmitButton>
        <Link href={backHref} className={buttonClass("secondary", "min-h-12 flex-1 md:min-h-11 md:flex-none")}>
          Cancel
        </Link>
      </div>
      {saveHint && <p id="edit-save-hint" aria-live="polite" className={`text-xs font-medium ${futureDateChosen ? "text-owe" : "text-neutral-500"}`}>{saveHint}</p>}
    </form>
  );
}
