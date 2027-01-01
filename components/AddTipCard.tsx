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
  allocateSigned, composeSplit, itemBasis, tipFromPercent,
  type ChargeInput, type CompositionMode,
} from "@/lib/composition";

type TipAction = "additional" | "replace";

/* Add tip after save (#360): custom amount first, presets on the
 * pre-tax subtotal, and a live per-person delta preview. When a tip
 * already exists the form stays hidden behind an explicit choice:
 * add more tip, or replace the tip that is there. The preview runs
 * the same composeSplit as the server, so Equal-mode rounding cannot
 * drift by a cent. */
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
  existingTipCents = 0,
  charges = [],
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
  existingTipCents?: number;
  charges?: ChargeInput[];
}) {
  const [action, setAction] = useState<TipAction | null>(
    existingTipCents > 0 ? null : "additional",
  );
  const [tipText, setTipText] = useState("");
  const tipCents = tryParseAmountCents(tipText, currency) ?? 0;
  const deltaCents = action === "replace" ? tipCents - existingTipCents : tipCents;
  const newTotalCents = totalInCents + deltaCents;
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

  const deltas = (() => {
    if (!action || tipCents <= 0 || deltaCents === 0 || participantIds.length === 0 || newTotalCents <= 0) {
      return participantIds.map(() => 0);
    }
    try {
      if (mode === "exact") throw new Error("exact preview follows current proportions");
      const nextTipCents = action === "replace" ? tipCents : existingTipCents + tipCents;
      const firstTip = charges.find((c) => c.kind === "tip");
      const nextCharges: ChargeInput[] = charges.filter((c) => c.kind !== "tip");
      if (nextCharges.length === 0 && charges.length === 0 && items.length > 0) {
        const remainder = totalInCents - itemsSubtotalCents;
        if (remainder !== 0) {
          nextCharges.push({
            kind: "unaccounted", label: "Tax, tip and extras",
            amountInCents: remainder, allocation: "equal", source: "legacy",
          });
        }
      }
      nextCharges.push({
        kind: "tip", label: "Tip", amountInCents: nextTipCents,
        allocation: firstTip?.allocation ?? "inherit",
        selectedUserIds: firstTip?.selectedUserIds,
        source: "manual",
      });
      let values: Record<string, number> = {};
      if (splitValues && participantIds.every((id) => Number.isInteger(splitValues[id]))) {
        values = Object.fromEntries(participantIds.map((id) => [id, splitValues[id]]));
      } else if (mode === "shares") {
        values = Object.fromEntries(participants.map((p) => [p.id, Math.max(p.owedInCents, 0)]));
        if (participantIds.every((id) => values[id] === 0)) {
          values = Object.fromEntries(participantIds.map((id) => [id, 1]));
        }
      } else if (mode === "percentage") {
        const owed = participants.map((p) => Math.max(p.owedInCents, 0));
        const total = owed.reduce((a, v) => a + v, 0) || 1;
        const pct = owed.map((v) => Math.floor((v * 100) / total));
        let rest = 100 - pct.reduce((a, v) => a + v, 0);
        for (let i = 0; rest > 0 && pct.length > 0; i = (i + 1) % pct.length) {
          pct[i] += 1;
          rest -= 1;
        }
        values = Object.fromEntries(participantIds.map((id, i) => [id, pct[i]]));
      }
      const after = composeSplit({
        totalInCents: newTotalCents,
        mode,
        participantIds,
        values,
        items,
        charges: nextCharges,
      }).splits;
      const afterById = new Map(after.map((s) => [s.userId, s.amountOwedInCents]));
      return participants.map((p) => (afterById.get(p.id) ?? p.owedInCents) - p.owedInCents);
    } catch {
      return allocateSigned(deltaCents, weights);
    }
  })();

  if (existingTipCents > 0 && action === null) {
    return (
      <div className="space-y-3">
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" role="alert">
          This expense already has a {formatMoney(existingTipCents, currency)} tip.
          Adding another tip would count tip twice unless that is really what you mean.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setAction("additional"); setTipText(""); }}
            className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-4 text-sm font-semibold text-neutral-700 transition hover:bg-brand-light active:scale-95 md:min-h-9"
          >
            Add more tip
          </button>
          <button
            type="button"
            onClick={() => {
              setAction("replace");
              setTipText(minorToInputText(existingTipCents, currency));
            }}
            className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-4 text-sm font-semibold text-neutral-700 transition hover:bg-brand-light active:scale-95 md:min-h-9"
          >
            Replace tip
          </button>
        </div>
      </div>
    );
  }

  const replacing = action === "replace";
  return (
    <form action={addTipForm} className="space-y-3">
      <input type="hidden" name="expenseId" value={expenseId} />
      <input type="hidden" name="baseVersion" value={version} />
      <input type="hidden" name="tipAction" value={action ?? "additional"} />
      <IdempotencyKeyField />
      {existingTipCents > 0 && (
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
          <p className="font-medium">
            {replacing
              ? `You are replacing the current ${formatMoney(existingTipCents, currency)} tip. The old tip will not be added again.`
              : `You are adding more tip on top of the current ${formatMoney(existingTipCents, currency)} tip.`}
          </p>
          <button
            type="button"
            onClick={() => { setAction(null); setTipText(""); }}
            className="mt-1 font-semibold underline"
          >
            Choose differently
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="add-tip-amount">
            {replacing
              ? "New tip amount"
              : existingTipCents > 0
                ? "Additional tip amount"
                : "Custom tip amount"}
          </Label>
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
        Presets are on the {itemsSubtotalCents > 0 ? "pre-tax subtotal" : "current total"}.
        {replacing
          ? ` Replacing the tip changes the final total to ${formatMoney(newTotalCents, currency)} and updates everyone's share.`
          : ` Adding tip raises the final total to ${formatMoney(newTotalCents, currency)} and updates everyone's share.`}
      </p>
      {tipCents > 0 && deltaCents !== 0 && (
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
                  {" "}({deltas[i] > 0 ? "+" : ""}{formatMoney(deltas[i], currency)})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <SubmitButton
        pendingLabel={replacing ? "Replacing tip…" : "Adding tip…"}
        disabled={tipCents <= 0 || deltaCents === 0 || newTotalCents <= 0}
      >
        {replacing ? "Replace tip" : existingTipCents > 0 ? "Add more tip" : "Add tip"}
      </SubmitButton>
    </form>
  );
}
