"use client";

import { useMemo, useState } from "react";
import { addGroupExpenseForm } from "@/app/actions";
import { CategorySelect } from "./CategorySelect";
import { CurrencySelect } from "./CurrencySelect";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { SplitModePicker, SplitParticipantRows, splitValidationError, type SplitMode } from "./SplitControls";
import { Input, Label, selectClass } from "./ui/ui";
import { SubmitButton } from "./SubmitButton";
import { IdempotencyKeyField } from "./IdempotencyKeyField";
import { SplitCoinPreview } from "./SplitCoinPreview";
import { splitPreview } from "@/lib/split-preview";
import { amountStep, minorToInputText } from "@/lib/currency";
import { amountParseError, tryParseAmountCents } from "@/lib/validate";

export interface GroupExpenseMember {
  id: string;
  name: string;
  email?: string;
}

export function GroupExpenseForm({
  groupId,
  baseCurrency,
  members,
  meId,
}: {
  groupId: string;
  baseCurrency: string;
  members: GroupExpenseMember[];
  meId: string;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(baseCurrency);
  const [paidById, setPaidById] = useState(meId);
  const [participantIds, setParticipantIds] = useState<string[]>(() => members.map((member) => member.id));
  const [mode, setMode] = useState<SplitMode>("equal");
  const [exactValues, setExactValues] = useState<Record<string, string>>({});
  const [percentageValues, setPercentageValues] = useState<Record<string, string>>({});
  const [shareValues, setShareValues] = useState<Record<string, string>>({});

  const people: PickerPerson[] = useMemo(
    () => members.map((member) => ({ ...member, name: member.id === meId ? "You" : member.name })),
    [members, meId],
  );
  const amountCents = tryParseAmountCents(amount, currency);
  const values = mode === "exact" ? exactValues : mode === "percentage" ? percentageValues : shareValues;
  const setValues = mode === "exact" ? setExactValues : mode === "percentage" ? setPercentageValues : setShareValues;
  const amountError = amountParseError(amount, currency);
  const validationError = amountError ?? splitValidationError({ amountCents, mode, participantIds, values, currency });
  // #341/#345: same gating and solo hint as the main add-expense form.
  const descriptionMissing = description.trim() === "";
  const amountMissing = amount.trim() === "";
  const missingHint = descriptionMissing && amountMissing
    ? "Add a description and an amount to save."
    : descriptionMissing
      ? "Add a description to save."
      : amountMissing
        ? "Add an amount to save."
        : null;
  const soloSelfPaid = participantIds.length === 1 && participantIds[0] === paidById;
  const previewById = new Map(
    splitPreview({ amountCents, mode, participantIds, values, currency }).shares.map((share) => [
      share.userId,
      share.amountOwedInCents,
    ]),
  );
  const coinShares = participantIds.map((id) => ({
    id,
    name: id === meId ? "You" : people.find((p) => p.id === id)?.name ?? "Someone",
    cents: previewById.get(id) ?? 0,
    isMe: id === meId,
  }));

  return (
    <form action={addGroupExpenseForm} className="space-y-4">
      <input type="hidden" name="groupId" value={groupId} />
      <IdempotencyKeyField />
      <div>
        <Label htmlFor="group-expense-description">Description</Label>
        <Input id="group-expense-description" name="description" required maxLength={200} placeholder="Dinner, hotel, taxi…" value={description} onChange={(event) => setDescription(event.target.value)} aria-invalid={descriptionMissing && !amountMissing || undefined} aria-describedby={missingHint ? "group-save-hint" : undefined} />
      </div>
      <div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
        <div>
          <Label htmlFor="group-expense-amount">Amount</Label>
          <Input
            id="group-expense-amount"
            name="amount"
            type="number"
            inputMode="decimal"
            step={amountStep(currency)}
            min={amountStep(currency)}
            required
            placeholder={minorToInputText(0, currency)}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className="text-right tabular-nums"
            aria-invalid={!!amountError || undefined}
            aria-describedby={amountError ? "group-amount-error" : undefined}
          />
        </div>
        <div>
          <Label htmlFor="group-expense-currency">Currency</Label>
          <CurrencySelect id="group-expense-currency" name="currency" value={currency} onChange={setCurrency} align="right" />
        </div>
      </div>
      {amountError && <p id="group-amount-error" aria-live="polite" className="mt-1.5 text-sm font-medium text-owe">{amountError}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="group-expense-paid-by">Paid by</Label>
          <select
            id="group-expense-paid-by"
            name="paidById"
            value={paidById}
            onChange={(event) => setPaidById(event.target.value)}
            className={`${selectClass} w-full`}
          >
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.id === meId ? "You" : member.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="group-expense-category">Category</Label>
          <CategorySelect id="group-expense-category" />
        </div>
      </div>

      <SplitCoinPreview shares={coinShares} amountCents={amountCents} currency={currency || baseCurrency} />
      <ParticipantPicker
        label="Split between"
        people={people}
        selectedIds={participantIds}
        onChange={setParticipantIds}
        name="participantIds"
        placeholder="Select group members"
      />
      {soloSelfPaid && (
        <p className="-mt-2 text-sm text-neutral-500">
          Only {paidById === meId ? "you are" : `${people.find((p) => p.id === paidById)?.name ?? "one person"} is`} in this split, so no one will owe anything.
        </p>
      )}
      <SplitModePicker mode={mode} onChange={setMode} />
      <SplitParticipantRows
        people={people}
        selectedIds={participantIds}
        mode={mode}
        amountCents={amountCents}
        currency={currency || baseCurrency}
        values={values}
        onValuesChange={setValues}
        payerId={paidById}
        meId={meId}
      />
      <div>
        <SubmitButton pendingLabel="Saving…" disabled={!!validationError || !!missingHint} className="min-h-12 w-full sm:w-auto md:min-h-11">
          Add expense
        </SubmitButton>
        {missingHint && <p id="group-save-hint" aria-live="polite" className="pt-1.5 text-xs font-medium text-neutral-500">{missingHint}</p>}
      </div>
    </form>
  );
}
