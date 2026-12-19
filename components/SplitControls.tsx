"use client";

import { clsx } from "clsx";
import { Avatar } from "./Avatar";
import { Input, Label } from "./ui/ui";
import { formatMoney } from "@/lib/format";
import { amountStep, minorToInputText } from "@/lib/currency";
import { splitPreview, type SplitMode } from "@/lib/split-preview";
import type { PickerPerson } from "./ParticipantPicker";

export type { SplitMode };

const MODES: { value: SplitMode; label: string; hint: string }[] = [
  { value: "equal", label: "Equal", hint: "Everyone selected pays the same." },
  { value: "exact", label: "Exact", hint: "Enter what each person owes." },
  { value: "percentage", label: "Percent", hint: "Percentages must total 100%." },
  { value: "shares", label: "Shares", hint: "Weights — a couple can count as 2." },
];

export function SplitModePicker({
  mode,
  onChange,
}: {
  mode: SplitMode;
  onChange: (mode: SplitMode) => void;
}) {
  return (
    <div>
      <Label>How to split</Label>
      <input type="hidden" name="mode" value={mode} />
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1 sm:grid-cols-4" role="group" aria-label="Split mode">
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={mode === option.value}
            onClick={() => onChange(option.value)}
            className={clsx(
              "min-h-11 rounded-lg px-2 text-sm font-semibold transition active:scale-[0.98] md:min-h-9",
              mode === option.value ? "bg-raised text-ink shadow-sm" : "text-neutral-500 hover:text-ink",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-neutral-500">{MODES.find((option) => option.value === mode)?.hint}</p>
    </div>
  );
}

export function SplitParticipantRows({
  people,
  selectedIds,
  mode,
  amountCents,
  currency,
  values,
  onValuesChange,
  payerId,
  meId,
}: {
  people: PickerPerson[];
  selectedIds: string[];
  mode: SplitMode;
  amountCents: number | null;
  currency: string;
  values: Record<string, string>;
  onValuesChange: (values: Record<string, string>) => void;
  payerId?: string;
  meId?: string;
}) {
  const preview = splitPreview({ amountCents, mode, participantIds: selectedIds, values, currency });
  const shareById = new Map(preview.shares.map((share) => [share.userId, share.amountOwedInCents]));
  const selectedPeople = people.filter((person) => selectedIds.includes(person.id));

  if (selectedPeople.length === 0) {
    return (
      <div className="rounded-xl bg-neutral-50 px-4 py-3 text-sm text-neutral-500">
        Choose who is splitting this expense above.
      </div>
    );
  }

  return (
    <div>
      <div className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white px-3">
        {selectedPeople.map((person) => {
          const share = shareById.get(person.id);
          const inputName =
            mode === "exact" ? `exact_${person.id}` : mode === "percentage" ? `pct_${person.id}` : mode === "shares" ? `share_${person.id}` : undefined;
          return (
            <div key={person.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <Avatar name={person.name} seed={person.email} size="sm" />
              {/* Name keeps a guaranteed minimum width in every mode so
                  the amount input can never squeeze it out of view; on
                  very narrow screens the input wraps below instead. */}
              <div className="min-w-28 flex-1 basis-32">
                <div className="truncate font-medium text-ink">
                  {person.id === meId ? "You" : person.name}
                  {person.id === payerId && <span className="ml-1.5 text-xs font-normal text-neutral-400">paid</span>}
                </div>
                <div className="text-xs text-neutral-500">
                  {share === undefined
                    ? amountCents === null
                      ? "Share appears once you enter an amount"
                      : "Share appears once the split is valid"
                    : mode === "equal"
                      ? person.id === meId
                        ? "your share"
                        : "their share"
                      : `${person.id === meId ? "your" : "their"} share ${formatMoney(share, currency)}`}
                </div>
              </div>
              {inputName ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <Input
                    name={inputName}
                    type="number"
                    inputMode="decimal"
                    step={mode === "exact" ? amountStep(currency) : "1"}
                    min={mode === "shares" ? "1" : "0"}
                    max={mode === "percentage" ? "100" : mode === "shares" ? "1000" : undefined}
                    value={values[person.id] ?? (mode === "shares" ? "1" : "")}
                    onChange={(event) => onValuesChange({ ...values, [person.id]: event.target.value })}
                    aria-label={
                      mode === "exact"
                        ? `Exact amount for ${person.name}`
                        : mode === "percentage"
                          ? `Percentage for ${person.name}`
                          : `Shares for ${person.name}`
                    }
                    placeholder={mode === "exact" ? minorToInputText(0, currency) : mode === "percentage" ? "%" : "1"}
                    className="w-24 text-right tabular-nums"
                  />
                  <span className="w-5 text-sm text-neutral-400">{mode === "percentage" ? "%" : mode === "shares" ? "×" : ""}</span>
                </div>
              ) : (
                <div className="shrink-0 text-right font-semibold tabular-nums text-ink">
                  {share === undefined ? "—" : formatMoney(share, currency)}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p aria-live="polite" className={clsx("mt-2 text-sm", preview.error && amountCents !== null ? "font-medium text-owe" : "text-neutral-500")}>
        {preview.error ?? `Shares add up to ${formatMoney(amountCents ?? 0, currency)}.`}
      </p>
    </div>
  );
}

/** Literal consequence line when the payer is not one of the split
 *  participants (#226): the payer is marked nowhere in the split rows,
 *  so without this the balance saving creates is invisible. Neutral
 *  ink: orange/teal stay reserved for money direction. */
export function PayerNotInSplitNote({
  payerName,
  isMe,
  pending,
  invited,
}: {
  payerName: string;
  isMe?: boolean;
  pending?: boolean;
  invited?: boolean;
}) {
  return (
    <p className="mt-1.5 text-sm text-neutral-600">
      {isMe
        ? "You paid and are not in this split, so everyone in the split owes you."
        : `${payerName} paid and is not in this split, so everyone in the split owes ${payerName}.`}
      {pending && <> {payerName}&rsquo;s friend request is still pending. Saving still creates this balance.</>}
      {invited && <> {payerName} has not signed up yet. Saving still creates this balance.</>}
    </p>
  );
}

export function splitValidationError({
  amountCents,
  mode,
  participantIds,
  values,
  currency = "USD",
}: {
  amountCents: number | null;
  mode: SplitMode;
  participantIds: string[];
  values: Record<string, string>;
  currency?: string;
}): string | null {
  return splitPreview({ amountCents, mode, participantIds, values, currency }).error;
}
