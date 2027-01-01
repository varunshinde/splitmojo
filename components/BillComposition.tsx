"use client";

import { useRef, useState } from "react";
import { clsx } from "clsx";
import { Input, Label } from "./ui/ui";
import { formatMoney } from "@/lib/format";
import { amountStep, minorPerMajor, minorToInputText } from "@/lib/currency";
import { tryParseAmountCents } from "@/lib/validate";
import {
  allocationSentence, tipFromPercent,
  type ChargeAllocation, type ChargeInput, type ChargeKind, type ChargeSource,
  type CompositionMode, type SlipMergeProposal,
} from "@/lib/composition";
import type { PickerPerson } from "./ParticipantPicker";

/* Bill composition UI (#360): items subtotal + tax + fees - discounts
 * + tip = final total. Charges are lines, never fake items. The tip
 * control owns the final total (adding tip raises it — the owner
 * scenario); other charge edits surface as an explicit unaccounted
 * difference with one-tap resolutions instead of an exceed-total
 * dead end. Allocation follows the split basis unless a charge's
 * collapsed override says otherwise. */

export interface ChargeDraft {
  key: string;
  kind: ChargeKind;
  label: string;
  /** Amount as typed in major units, always unsigned; the kind
   *  decides the sign (discounts negative, unaccounted signed). */
  amount: string;
  /** Only for unaccounted drafts: the stored sign. */
  negative?: boolean;
  allocation: ChargeAllocation;
  selectedIds: string[];
  source: ChargeSource;
}

let chargeCounter = 0;
export function newChargeDraft(
  kind: ChargeKind,
  label = "",
  amountInCents = 0,
  currency = "USD",
  source: ChargeSource = "manual",
  allocation: ChargeAllocation = "inherit",
  selectedIds: string[] = [],
): ChargeDraft {
  chargeCounter += 1;
  const minor = Math.round((Math.abs(amountInCents) / 100) * minorPerMajor(currency));
  return {
    key: `charge-${chargeCounter}-${kind}`,
    kind,
    label: label || (kind === "tax" ? "Tax" : kind === "tip" ? "Tip" : kind === "fee" ? "Fee" : kind === "discount" ? "Discount" : "Unaccounted difference"),
    amount: minor > 0 ? minorToInputText(minor, currency) : "",
    negative: amountInCents < 0,
    allocation,
    selectedIds,
    source,
  };
}

/** Drafts from OCR charges (amounts are OCR major x100). */
export function chargeDraftsFromOcr(
  charges: { kind: ChargeKind; label: string; amountInCents: number }[] | undefined,
  currency: string,
): ChargeDraft[] {
  return (charges ?? []).map((c) => newChargeDraft(c.kind, c.label, c.amountInCents, currency, "ocr"));
}

/** Drafts from stored charge rows (amounts already in minor units). */
export function chargeDraftsFromStored(
  charges: {
    kind: string; label: string; amountInCents: number;
    allocation: string; selectedUserIds: string[]; source: string;
  }[],
  currency: string,
): ChargeDraft[] {
  return charges.map((c) => {
    const draft = newChargeDraft(
      c.kind as ChargeKind, c.label, 0, currency,
      (c.source as ChargeSource) || "manual",
      (c.allocation as ChargeAllocation) || "inherit",
      c.selectedUserIds,
    );
    draft.amount = c.amountInCents !== 0 ? minorToInputText(Math.abs(c.amountInCents), currency) : "";
    draft.negative = c.amountInCents < 0;
    return draft;
  });
}

export function chargeDraftCents(draft: ChargeDraft, currency = "USD"): number {
  const cents = tryParseAmountCents(draft.amount, currency) ?? 0;
  if (draft.kind === "discount") return -cents;
  if (draft.kind === "unaccounted" && draft.negative) return -cents;
  return cents;
}

export function validChargeDrafts(drafts: ChargeDraft[], currency = "USD"): ChargeInput[] {
  return drafts
    .filter((d) => chargeDraftCents(d, currency) !== 0)
    .map((d, i) => ({
      kind: d.kind,
      label: d.label.trim() || undefined,
      amountInCents: chargeDraftCents(d, currency),
      allocation: d.allocation,
      selectedUserIds: d.selectedIds,
      source: d.source,
      sortOrder: i,
    }));
}

export async function hashFile(file: File): Promise<string> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return `unhashed-${file.name}-${file.size}`;
  }
}

const TIP_PRESETS = [15, 18, 20, 25];

export function CompositionSection({
  charges,
  onChargesChange,
  itemsSubtotalCents,
  totalCents,
  onTotalDelta,
  onSetTotal,
  currency,
  mode,
  participants,
  existingTipCents = 0,
}: {
  charges: ChargeDraft[];
  onChargesChange: (charges: ChargeDraft[]) => void;
  itemsSubtotalCents: number;
  totalCents: number | null;
  /** Tip edits move the final total by the same delta. */
  onTotalDelta: (deltaCents: number) => void;
  onSetTotal: (totalCents: number) => void;
  currency: string;
  mode: CompositionMode;
  participants: PickerPerson[];
  /** Tip already saved on this expense (edit surface). Changing the
   *  tip amount replaces it; it is never added a second time. */
  existingTipCents?: number;
}) {
  const [tipBasis, setTipBasis] = useState<"subtotal" | "total">("subtotal");
  const [customPercent, setCustomPercent] = useState("");
  const [keptDifference, setKeptDifference] = useState<number | null>(null);
  const taxDraft = charges.find((c) => c.kind === "tax");
  const tipDraft = charges.find((c) => c.kind === "tip");
  const otherDrafts = charges.filter((c) => c.kind !== "tax" && c.kind !== "tip");
  const taxCents = taxDraft ? chargeDraftCents(taxDraft, currency) : 0;
  const tipCents = tipDraft ? chargeDraftCents(tipDraft, currency) : 0;
  const otherCents = otherDrafts.reduce((a, c) => a + chargeDraftCents(c, currency), 0);
  const compositionTotal = itemsSubtotalCents + taxCents + tipCents + otherCents;
  const unaccounted = totalCents !== null ? totalCents - compositionTotal : null;
  const tipBasisCents = tipBasis === "subtotal"
    ? itemsSubtotalCents
    : Math.max((totalCents ?? compositionTotal) - tipCents, 0);
  // Last tip amount the total already reflects, so typing in the tip
  // field moves the total by exactly the typed delta.
  const committedTip = useRef(tipCents);
  if (
    Math.abs(committedTip.current - tipCents) > 0 &&
    (typeof document === "undefined" || document.activeElement?.id !== "composition-tip")
  ) {
    committedTip.current = tipCents;
  }

  const emptyTipDraft = useRef(newChargeDraft("tip", "Tip", 0, currency)).current;

  function upsertCharge(kind: ChargeKind, patch: Partial<ChargeDraft>) {
    const existing = charges.find((c) => c.kind === kind);
    if (existing) {
      onChargesChange(charges.map((c) => (c.key === existing.key ? { ...c, ...patch } : c)));
    } else {
      onChargesChange([...charges, { ...newChargeDraft(kind, "", 0, currency), ...patch }]);
    }
  }

  function setTipCents(nextTipCents: number, source: ChargeSource = "manual") {
    const delta = nextTipCents - committedTip.current;
    committedTip.current = nextTipCents;
    upsertCharge("tip", {
      amount: nextTipCents > 0 ? minorToInputText(nextTipCents, currency) : "",
      source,
    });
    if (delta !== 0) onTotalDelta(delta);
  }

  function updateDraft(key: string, patch: Partial<ChargeDraft>) {
    onChargesChange(charges.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  }

  function removeDraft(draft: ChargeDraft) {
    if (draft.kind === "tip") {
      const cents = chargeDraftCents(draft, currency);
      committedTip.current = 0;
      if (cents !== 0) onTotalDelta(-cents);
    }
    onChargesChange(charges.filter((c) => c.key !== draft.key));
  }

  const allocationSelect = (draft: ChargeDraft) => (
    <details className="mt-1">
      <summary className="inline-flex min-h-9 cursor-pointer items-center text-xs font-medium text-neutral-500 hover:text-ink">
        Who pays this? {draft.allocation === "inherit" ? "Follow the split" : draft.allocation === "selected" ? "Only selected people" : draft.allocation === "items" ? "By items" : draft.allocation === "shares" ? "By shares" : "Equal"}
      </summary>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <select
          aria-label={`Allocation for ${draft.label}`}
          value={draft.allocation}
          onChange={(e) => updateDraft(draft.key, { allocation: e.target.value as ChargeAllocation })}
          className="min-h-11 rounded-lg border border-neutral-300 bg-white px-2 text-sm md:min-h-9"
        >
          <option value="inherit">Follow split</option>
          <option value="equal">Equal</option>
          <option value="items">By items</option>
          <option value="shares">By shares</option>
          <option value="selected">Only selected people</option>
        </select>
        {draft.allocation === "selected" && participants.map((person) => (
          <button
            key={person.id}
            type="button"
            aria-pressed={draft.selectedIds.includes(person.id)}
            onClick={() => updateDraft(draft.key, {
              selectedIds: draft.selectedIds.includes(person.id)
                ? draft.selectedIds.filter((id) => id !== person.id)
                : [...draft.selectedIds, person.id],
            })}
            className={clsx(
              "inline-flex min-h-9 items-center rounded-full px-3 text-xs font-semibold transition active:scale-95",
              draft.selectedIds.includes(person.id) ? "bg-brand text-onbrand" : "bg-neutral-100 text-neutral-600",
            )}
          >
            {person.name}
          </button>
        ))}
      </div>
    </details>
  );

  const chargeRow = (draft: ChargeDraft, opts: { fixedLabel?: string; id?: string; onAmount?: (text: string) => void; hideRemove?: boolean } = {}) => (
    <div key={draft.key} className="py-1.5">
      <div className="flex items-center gap-2">
        {opts.fixedLabel ? (
          <span className="min-w-0 flex-1 text-sm font-medium text-ink">{opts.fixedLabel}</span>
        ) : (
          <Input
            value={draft.label}
            onChange={(e) => updateDraft(draft.key, { label: e.target.value })}
            maxLength={100}
            aria-label="Charge label"
            className="min-w-0 flex-1"
          />
        )}
        <span className="text-sm text-neutral-400">{draft.kind === "discount" || (draft.kind === "unaccounted" && draft.negative) ? "−" : ""}</span>
        <Input
          id={opts.id}
          value={draft.amount}
          onChange={(e) => (opts.onAmount ? opts.onAmount(e.target.value) : updateDraft(draft.key, { amount: e.target.value }))}
          type="number"
          inputMode="decimal"
          step={amountStep(currency)}
          min="0"
          placeholder={minorToInputText(0, currency)}
          aria-label={`${opts.fixedLabel ?? draft.label} amount`}
          className="w-24 shrink-0 text-right tabular-nums"
        />
        {opts.hideRemove ? <span className="min-w-11 md:min-w-9" /> : <button
          type="button"
          onClick={() => removeDraft(draft)}
          aria-label={`Remove ${opts.fixedLabel ?? draft.label}`}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-neutral-400 transition hover:bg-red-50 hover:text-red-700 active:scale-95 md:min-h-9 md:min-w-9"
        >
          <svg fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>}
      </div>
      {allocationSelect(draft)}
    </div>
  );

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-3">
      <Label>Tax, tip and fees</Label>
      <p className="mt-0.5 text-xs text-neutral-500">
        Type what is on the bill. If the parts do not add up to the total, the difference is shown below — never hidden.
      </p>
      {existingTipCents > 0 && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" role="alert">
          This expense already has a {formatMoney(existingTipCents, currency)} tip. Changing the tip amount here replaces it; it will not be added again.
        </p>
      )}
      <div className="divide-y divide-neutral-100">
        {itemsSubtotalCents > 0 && (
          <div className="flex items-center justify-between py-1.5 text-sm">
            <span className="text-neutral-600">Items subtotal</span>
            <span className="font-medium tabular-nums">{formatMoney(itemsSubtotalCents, currency)}</span>
          </div>
        )}
        {taxDraft
          ? chargeRow(taxDraft, { fixedLabel: "Tax" })
          : (
            <div className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 text-sm font-medium text-ink">Tax</span>
              <Input
                value=""
                onChange={(e) => upsertCharge("tax", { amount: e.target.value })}
                type="number" inputMode="decimal" step={amountStep(currency)} min="0"
                placeholder={minorToInputText(0, currency)} aria-label="Tax amount"
                className="w-24 shrink-0 text-right tabular-nums"
              />
              <span className="min-w-11 md:min-w-9" />
            </div>
          )}
        {otherDrafts.map((draft) => chargeRow(draft))}
        <div className="py-1.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tip presets">
            <span className="mr-1 text-sm font-medium text-ink">Tip</span>
            {TIP_PRESETS.map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={tipBasisCents <= 0}
                onClick={() => setTipCents(tipFromPercent(tipBasisCents, pct))}
                className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3 text-sm font-semibold text-neutral-700 transition hover:bg-brand-light active:scale-95 disabled:opacity-40 md:min-h-9"
              >
                {pct}%
              </button>
            ))}
            <span className="inline-flex items-center gap-1">
              <Input
                value={customPercent}
                onChange={(e) => setCustomPercent(e.target.value)}
                type="number" inputMode="decimal" min="0" max="200" placeholder="%"
                aria-label="Custom tip percent"
                className="w-16 text-right tabular-nums"
              />
              <button
                type="button"
                disabled={tipBasisCents <= 0 || !(Number(customPercent) > 0)}
                onClick={() => setTipCents(tipFromPercent(tipBasisCents, Number(customPercent)))}
                className="inline-flex min-h-11 items-center rounded-full bg-neutral-100 px-3 text-sm font-semibold text-neutral-700 transition hover:bg-brand-light active:scale-95 disabled:opacity-40 md:min-h-9"
              >
                Apply
              </button>
            </span>
            <span className="ml-auto inline-flex items-center gap-1 text-xs text-neutral-500">
              on
              <button
                type="button" aria-pressed={tipBasis === "subtotal"}
                onClick={() => setTipBasis("subtotal")}
                className={clsx("min-h-9 rounded-full px-2 font-semibold", tipBasis === "subtotal" ? "bg-brand text-onbrand" : "bg-neutral-100")}
              >
                subtotal
              </button>
              <button
                type="button" aria-pressed={tipBasis === "total"}
                onClick={() => setTipBasis("total")}
                className={clsx("min-h-9 rounded-full px-2 font-semibold", tipBasis === "total" ? "bg-brand text-onbrand" : "bg-neutral-100")}
              >
                total
              </button>
            </span>
          </div>
          {chargeRow(tipDraft ?? emptyTipDraft, {
            fixedLabel: "Custom tip amount",
            id: "composition-tip",
            hideRemove: !tipDraft,
            onAmount: (text) => {
              const next = tryParseAmountCents(text, currency) ?? 0;
              const delta = next - committedTip.current;
              committedTip.current = next;
              upsertCharge("tip", { amount: text, source: "manual" });
              if (delta !== 0) onTotalDelta(delta);
            },
          })}
          {!tipDraft && (
            <p className="pt-1 text-xs text-neutral-500">
              {itemsSubtotalCents > 0
                ? "No tip yet. Type an amount, pick a percent, or scan the signed slip. Adding tip updates the total for you."
                : "No tip yet. Type an amount or pick a percent. Adding tip updates the total for you."}
            </p>
          )}
        </div>
        {unaccounted !== null && unaccounted !== 0 && (
          <div className="flex items-center justify-between py-1.5 text-sm">
            <span className="text-neutral-600">Unaccounted difference</span>
            <span className={clsx("font-medium tabular-nums", unaccounted < 0 && "text-owe")}>
              {formatMoney(unaccounted, currency)}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between py-1.5 text-sm font-semibold">
          <span>Final total</span>
          <span className="tabular-nums">{totalCents !== null ? formatMoney(totalCents, currency) : "—"}</span>
        </div>
      </div>

      <div className="mt-1 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => onChargesChange([...charges, newChargeDraft("fee", "Service fee", 0, currency)])}
          className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-brand-dark transition hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          Add fee
        </button>
        <button
          type="button"
          onClick={() => onChargesChange([...charges, newChargeDraft("discount", "Discount", 0, currency)])}
          className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-brand-dark transition hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          Add discount
        </button>
      </div>

      <p className="mt-1 text-xs text-neutral-500">{allocationSentence(mode)}</p>

      {unaccounted !== null && unaccounted !== 0 && keptDifference !== unaccounted && totalCents !== null && (
        <div className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900" aria-live="polite">
          <p>
            {unaccounted < 0
              ? `The parts add up to ${formatMoney(compositionTotal, currency)}, which is ${formatMoney(-unaccounted, currency)} more than the ${formatMoney(totalCents, currency)} total. Choose how to fix it, or keep the difference.`
              : `${formatMoney(unaccounted, currency)} of the total is not explained yet. Add it to tip or tax, or keep it as an unaccounted difference split the same way.`}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onSetTotal(compositionTotal)}
              className="inline-flex min-h-11 items-center rounded-full bg-white px-3 text-sm font-semibold ring-1 ring-amber-300 transition active:scale-95 md:min-h-9"
            >
              Update total to {formatMoney(compositionTotal, currency)}
            </button>
            {unaccounted > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const nextTip = tipCents + unaccounted;
                    committedTip.current = nextTip;
                    upsertCharge("tip", { amount: minorToInputText(nextTip, currency), source: "manual" });
                  }}
                  className="inline-flex min-h-11 items-center rounded-full bg-white px-3 text-sm font-semibold ring-1 ring-amber-300 transition active:scale-95 md:min-h-9"
                >
                  Add {formatMoney(unaccounted, currency)} to tip
                </button>
                <button
                  type="button"
                  onClick={() => upsertCharge("tax", { amount: minorToInputText(taxCents + unaccounted, currency), source: "manual" })}
                  className="inline-flex min-h-11 items-center rounded-full bg-white px-3 text-sm font-semibold ring-1 ring-amber-300 transition active:scale-95 md:min-h-9"
                >
                  Add {formatMoney(unaccounted, currency)} to tax
                </button>
              </>
            )}
            {unaccounted < 0 && (
              <button
                type="button"
                onClick={() => onChargesChange([
                  ...charges,
                  { ...newChargeDraft("discount", "Discount / rounding", 0, currency), amount: minorToInputText(-unaccounted, currency) },
                ])}
                className="inline-flex min-h-11 items-center rounded-full bg-white px-3 text-sm font-semibold ring-1 ring-amber-300 transition active:scale-95 md:min-h-9"
              >
                Add a {formatMoney(-unaccounted, currency)} discount
              </button>
            )}
            <button
              type="button"
              onClick={() => setKeptDifference(unaccounted)}
              className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold transition active:scale-95 md:min-h-9"
            >
              Keep difference
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const SLIP_WARNING_TEXT: Record<string, string> = {
  duplicate_slip: "This looks like the same photo already attached — adding it again would not change anything.",
  tip_already_present: "A tip is already on this expense. Using the slip tip replaces it, so it is not counted twice.",
  service_charge_already_included: "A service charge is already included — check this slip tip is additional, not the same charge.",
  slip_total_lower: "The slip total is lower than the current total. Double-check before using it.",
  large_tip: "That tip is over 40% of the bill — double-check the amount.",
  merchant_mismatch: "The merchant on the slip does not match the receipt.",
};

export function SlipMergeSheet({
  proposal,
  currentTotalCents,
  currency,
  onUseBoth,
  onUseTotalOnly,
  onCancel,
}: {
  proposal: SlipMergeProposal;
  currentTotalCents: number | null;
  currency: string;
  onUseBoth: () => void;
  onUseTotalOnly: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="rounded-2xl border border-brand/40 bg-brand-light/40 p-3" role="dialog" aria-label="Signed slip found">
      <p className="font-semibold text-ink">Signed slip found</p>
      <p className="mt-0.5 text-sm text-neutral-700">
        {proposal.tipInCents !== null && <>Tip {formatMoney(proposal.tipInCents, currency)}{proposal.tipInferred ? " (from the totals)" : ""}. </>}
        {proposal.totalInCents !== null && <>Final total {formatMoney(proposal.totalInCents, currency)}. </>}
        {currentTotalCents !== null && <>Current total {formatMoney(currentTotalCents, currency)}.</>}
      </p>
      {proposal.warnings.map((warning) => (
        <p key={warning} className="mt-1 text-sm font-medium text-amber-800">
          {SLIP_WARNING_TEXT[warning] ?? warning}
        </p>
      ))}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button" onClick={onUseBoth}
          className="inline-flex min-h-11 items-center rounded-full bg-brand px-4 text-sm font-semibold text-onbrand transition active:scale-95 md:min-h-9"
        >
          Use tip and total
        </button>
        <button
          type="button" onClick={onUseTotalOnly}
          className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-semibold ring-1 ring-neutral-300 transition active:scale-95 md:min-h-9"
        >
          Use total only
        </button>
        <button
          type="button" onClick={onCancel}
          className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold text-neutral-600 transition active:scale-95 md:min-h-9"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
