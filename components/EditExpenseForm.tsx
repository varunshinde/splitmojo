"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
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

export interface EditExpensePerson {
  id: string;
  name: string;
  email?: string;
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
}) {
  const [description, setDescription] = useState(expense.description);
  const [date, setDate] = useState(expense.dateISO);
  const [amount, setAmount] = useState(minorToInputText(expense.amountInCents, expense.currency));
  const [currency, setCurrency] = useState(expense.currency);
  const [paidById, setPaidById] = useState(expense.paidById);
  const [participantIds, setParticipantIds] = useState<string[]>(partyIds);
  const [mode, setMode] = useState<SplitMode>(defaultMode);
  const [exactValues, setExactValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(splitByUser).map(([id, cents]) => [id, minorToInputText(cents, expense.currency)])),
  );
  const [percentageValues, setPercentageValues] = useState<Record<string, string>>(() =>
    percentageDefaults(partyIds, splitByUser, expense.amountInCents),
  );
  const [shareValues, setShareValues] = useState<Record<string, string>>({});

  const pickerPeople: PickerPerson[] = useMemo(
    () => people.map((person) => ({ ...person, name: person.id === meId ? "You" : person.name })),
    [people, meId],
  );
  const amountCents = tryParseAmountCents(amount, currency);
  const values = mode === "exact" ? exactValues : mode === "percentage" ? percentageValues : shareValues;
  const setValues = mode === "exact" ? setExactValues : mode === "percentage" ? setPercentageValues : setShareValues;
  const amountError = hasItems ? null : amountParseError(amount, currency);
  const validationError = hasItems
    ? null
    : amountError ??
      splitValidationError({ amountCents, mode, participantIds, values, currency });
  // #341/#343: same gating as add-expense. A newly chosen future date
  // blocks with a reason; an expense that already sits in the future
  // stays editable (its date is history, not a fresh typo).
  const descriptionMissing = description.trim() === "";
  const amountMissing = !hasItems && amount.trim() === "";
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
    <form action={editExpenseForm} className="space-y-4">
      <input type="hidden" name="expenseId" value={expense.id} />
      <div>
        <Label htmlFor="edit-description">Description</Label>
        <Input id="edit-description" name="description" required maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} aria-invalid={descriptionMissing && !amountMissing || undefined} aria-describedby={missingHint ? "edit-save-hint" : undefined} />
      </div>
      <div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
        <div>
          <Label htmlFor="edit-amount">Amount</Label>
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
            disabled={hasItems}
            className="text-right tabular-nums"
            aria-invalid={!!amountError || undefined}
            aria-describedby={amountError ? "edit-amount-error" : undefined}
          />
        </div>
        <div>
          <Label htmlFor="edit-currency">Currency</Label>
          <CurrencySelect id="edit-currency" name="currency" value={currency} onChange={setCurrency} disabled={hasItems} align="right" />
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
          disabled={hasItems}
        >
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.id === meId ? "You" : person.name}
            </option>
          ))}
        </select>
      </div>

      {!hasItems && (
        <>
          <ParticipantPicker
            label="Split between"
            people={pickerPeople}
            selectedIds={participantIds}
            onChange={setParticipantIds}
            name="participantIds"
            placeholder="Select people"
          />
          <SplitModePicker mode={mode} onChange={setMode} />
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
          />
        </>
      )}

      <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 flex gap-2 rounded-2xl bg-white/95 p-2 shadow-lg ring-1 ring-neutral-200 backdrop-blur md:static md:bg-transparent md:p-0 md:shadow-none md:ring-0">
        <SubmitButton pendingLabel="Saving…" disabled={!!validationError || !!saveHint} className="min-h-12 flex-1 md:min-h-11 md:flex-none">
          Save changes
        </SubmitButton>
        <Link href={backHref} className={buttonClass("secondary", "min-h-12 flex-1 md:min-h-11 md:flex-none")}>
          Cancel
        </Link>
      </div>
      {saveHint && <p id="edit-save-hint" aria-live="polite" className={`text-xs font-medium ${futureDateChosen ? "text-owe" : "text-neutral-500"}`}>{saveHint}</p>}
    </form>
  );
}
