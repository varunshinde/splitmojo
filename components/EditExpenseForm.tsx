"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { editExpenseForm } from "@/app/actions";
import { CategorySelect } from "./CategorySelect";
import { CurrencySelect } from "./CurrencySelect";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { PayerNotInSplitNote, SplitModePicker, SplitParticipantRows, splitValidationError, type SplitMode } from "./SplitControls";
import { Button, buttonClass, Input, Label, selectClass } from "./ui/ui";
import { amountStep, minorToInputText } from "@/lib/currency";
import { amountParseError, tryParseAmountCents } from "@/lib/validate";

export interface EditExpensePerson {
  id: string;
  name: string;
  email?: string;
  isPlaceholder?: boolean;
  pending?: boolean;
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
  const validationError = hasItems
    ? null
    : amountParseError(amount, currency) ??
      splitValidationError({ amountCents, mode, participantIds, values, currency });

  return (
    <form action={editExpenseForm} className="space-y-4">
      <input type="hidden" name="expenseId" value={expense.id} />
      <div>
        <Label htmlFor="edit-description">Description</Label>
        <Input id="edit-description" name="description" required maxLength={200} defaultValue={expense.description} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_10rem] gap-3">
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
          />
        </div>
        <div>
          <Label htmlFor="edit-currency">Currency</Label>
          <CurrencySelect id="edit-currency" name="currency" value={currency} onChange={setCurrency} disabled={hasItems} align="right" />
        </div>
      </div>
      <div>
        <Label htmlFor="edit-category">Category</Label>
        <CategorySelect id="edit-category" defaultValue={expense.category} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="edit-date">Date</Label>
          <Input id="edit-date" name="date" type="date" defaultValue={expense.dateISO} />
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
              {person.id === meId ? "You" : person.name}{person.pending ? " · request pending" : person.isPlaceholder ? " · invited" : ""}
            </option>
          ))}
        </select>
        {!participantIds.includes(paidById) && (
          <PayerNotInSplitNote payerName={people.find((person) => person.id === paidById)?.name ?? "Someone"} isMe={paidById === meId} pending={people.find((person) => person.id === paidById)?.pending} invited={people.find((person) => person.id === paidById)?.isPlaceholder} />
        )}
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
        <Button type="submit" disabled={!!validationError} className="min-h-12 flex-1 md:min-h-11 md:flex-none">
          Save changes
        </Button>
        <Link href={backHref} className={buttonClass("secondary", "min-h-12 flex-1 md:min-h-11 md:flex-none")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
