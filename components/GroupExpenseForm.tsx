"use client";

import { useMemo, useState } from "react";
import { addGroupExpenseForm } from "@/app/actions";
import { CategorySelect } from "./CategorySelect";
import { CurrencySelect } from "./CurrencySelect";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { PayerNotInSplitNote, SplitModePicker, SplitParticipantRows, splitValidationError, type SplitMode } from "./SplitControls";
import { Button, Input, Label, selectClass } from "./ui/ui";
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
  const validationError = amountParseError(amount, currency) ?? splitValidationError({ amountCents, mode, participantIds, values, currency });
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
      <div>
        <Label htmlFor="group-expense-description">Description</Label>
        <Input id="group-expense-description" name="description" required maxLength={200} placeholder="Dinner, hotel, taxi…" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_10rem] gap-3">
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
          />
        </div>
        <div>
          <Label htmlFor="group-expense-currency">Currency</Label>
          <CurrencySelect id="group-expense-currency" name="currency" value={currency} onChange={setCurrency} align="right" />
        </div>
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
          {!participantIds.includes(paidById) && (
            <PayerNotInSplitNote payerName={members.find((m) => m.id === paidById)?.name ?? "Someone"} isMe={paidById === meId} />
          )}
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
      <Button type="submit" disabled={!!validationError} className="min-h-12 w-full sm:w-auto md:min-h-11">
        Add expense
      </Button>
    </form>
  );
}
