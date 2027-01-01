"use client";

import { useState } from "react";
import { addTipForm } from "@/app/actions";
import { Input, Label } from "./ui/ui";
import { SubmitButton } from "./SubmitButton";
import { IdempotencyKeyField } from "./IdempotencyKeyField";
import { formatMoney } from "@/lib/format";
import { amountStep, minorToInputText } from "@/lib/currency";
import { tryParseAmountCents } from "@/lib/validate";
import {
  allocateSigned, itemBasis, tipFromPercent, type CompositionMode,
} from "@/lib/composition";

/* Add tip after save (#360): presets on the pre-tax subtotal, a live
 * per-person delta preview, and a settlements warning when money has
 * already moved. The server recomposes authoritatively; this preview
 * allocates just the new tip by the same basis, which is exactly the
 * delta when nothing else changes. */
export function AddTipCard({
  expenseId,
  currency,
  totalInCents,
  itemsSubtotalCents,
  mode,
  participants,
  items,
  splitValues,
  version,
  settlementsExist,
  meId,
}: {
  expenseId: string;
  currency: string;
  totalInCents: number;
  itemsSubtotalCents: number;
  mode: CompositionMode;
  participants: { id: string; name: string; owedInCents: number }[];
  items: { amountInCents: number; assignedToUserIds: string[] }[];
  splitValues: Record<string, number> | null;
  version: number;
  settlementsExist: boolean;
  meId: string;
}) {
  const [tipText, setTipText] = useState("");
  const tipCents = tryParseAmountCents(tipText, currency) ?? 0;
  const basisCents = itemsSubtotalCents > 0 ? itemsSubtotalCents : totalInCents;
  const participantIds = participants.map((p) => p.id);
  const weights = (() => {
    switch (mode) {
      case "items":
        return itemBasis(items, participantIds).basis;
      case "shares":
        return participantIds.map((id) => splitValues?.[id] ?? Math.max(participants.find((p) => p.id === id)?.owedInCents ?? 0, 0));
      case "percentage":
        return participantIds.map((id) => splitValues?.[id] ?? 0);
      case "exact":
        return participants.map((p) => Math.max(p.owedInCents, 0));
      default:
        return participantIds.map(() => 1);
    }
  })();
  const deltas = tipCents > 0 && participantIds.length > 0
    ? allocateSigned(tipCents, weights)
    : participantIds.map(() => 0);

  return (
    <form action={addTipForm} className="space-y-3">
      <input type="hidden" name="expenseId" value={expenseId} />
      <input type="hidden" name="baseVersion" value={version} />
      <IdempotencyKeyField />
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="add-tip-amount">Tip amount</Label>
          <Input
            id="add-tip-amount"
            name="tipAmount"
            type="number"
            inputMode="decimal"
            step={amountStep(currency)}
            min={amountStep(currency)}
            required
            value={tipText}
            onChange={(e) => setTipText(e.target.value)}
            placeholder={minorToInputText(0, currency)}
            className="w-28 text-right tabular-nums"
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tip presets on subtotal">
          {[15, 18, 20, 25].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => setTipText(minorToInputText(tipFromPercent(basisCents, pct), currency))}
              className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3 text-sm font-semibold text-neutral-700 transition hover:bg-brand-light active:scale-95 md:min-h-9"
            >
              {pct}%
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-neutral-500">
        Presets are on the {itemsSubtotalCents > 0 ? "pre-tax subtotal" : "current total"}. Adding tip raises the
        final total to {formatMoney(totalInCents + tipCents, currency)} and updates everyone&apos;s share.
      </p>
      {tipCents > 0 && (
        <div className="rounded-xl bg-neutral-50 px-3 py-2 text-sm" aria-live="polite">
          {settlementsExist && (
            <p className="mb-1 font-medium text-amber-800">
              Settlements already exist with these people. This updates what everyone owes; settled amounts are not rewritten.
            </p>
          )}
          <ul className="space-y-0.5">
            {participants.map((person, i) => (
              <li key={person.id} className="flex justify-between gap-3">
                <span>{person.id === meId ? "You" : person.name}</span>
                <span className="tabular-nums">
                  {formatMoney(person.owedInCents, currency)} → {formatMoney(person.owedInCents + deltas[i], currency)}
                  {" "}(+{formatMoney(deltas[i], currency)})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <SubmitButton pendingLabel="Adding tip…" disabled={tipCents <= 0}>
        Add tip
      </SubmitButton>
    </form>
  );
}
