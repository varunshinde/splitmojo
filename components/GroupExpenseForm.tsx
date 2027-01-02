"use client";

import { useMemo, useState, useTransition } from "react";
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
import { composeSplit, proposeSlipMerge, type SlipMergeProposal } from "@/lib/composition";
import { CameraIcon, ScanReceiptButton } from "./ScanReceipt";
import {
  ScannedItems, newScanItemDraft, scanItemCents, scanItemsError, scanMinorFromOcr,
  validScanItems, type ScanItemDraft,
} from "./ScannedItems";
import {
  CompositionSection, SlipMergeSheet, chargeDraftCents, chargeDraftsFromOcr,
  hashFile, newChargeDraft, validChargeDrafts, type ChargeDraft,
} from "./BillComposition";
import type { PendingScan } from "@/lib/scan-handoff";

export interface GroupExpenseMember {
  id: string;
  name: string;
  email?: string;
  /** Asked to join the group, not in it yet. */
  invited?: boolean;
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
  // #360 group parity: same items/charges/scan/slip flow as the
  // global form, in place — no reduced manual-only form.
  const [scan, setScan] = useState<PendingScan | null>(null);
  const [scanRole, setScanRole] = useState<"itemized" | "signed_slip" | "other">("itemized");
  const [slipScan, setSlipScan] = useState<PendingScan | null>(null);
  const [pendingSlip, setPendingSlip] = useState<{ scan: PendingScan; proposal: SlipMergeProposal } | null>(null);
  const [scanHash, setScanHash] = useState<string | null>(null);
  const [slipHash, setSlipHash] = useState<string | null>(null);
  const [scanItems, setScanItems] = useState<ScanItemDraft[]>([]);
  const [charges, setCharges] = useState<ChargeDraft[]>([]);
  const [showItems, setShowItems] = useState(true);
  const [saving, startSaving] = useTransition();

  const people: PickerPerson[] = useMemo(
    () => members.map((member) => ({ ...member, name: member.id === meId ? "You" : member.name, note: member.invited ? "invited" : undefined })),
    [members, meId],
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
  const tipChargeCents = charges.filter((c) => c.kind === "tip")
    .reduce((sum, c) => sum + chargeDraftCents(c, currency), 0);
  const serviceChargeCents = charges
    .filter((c) => c.kind === "fee" && /service|gratuity/i.test(c.label))
    .reduce((sum, c) => sum + chargeDraftCents(c, currency), 0);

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

  function applyScan(next: PendingScan) {
    if (scan && scanRole !== "signed_slip" && (next.parsed.isSignedSlip || next.parsed.items.length === 0)) {
      void proposeSlip(next);
      return;
    }
    if (scan && scanRole === "signed_slip" && next.parsed.items.length > 0) {
      // Slip first, itemized second: keep the slip (and its tip/total),
      // adopt the items and any tax/fees the slip could not show.
      setSlipScan(scan);
      setSlipHash(scanHash);
      setScan(next);
      setScanRole("itemized");
      void hashFile(next.file).then(setScanHash);
      if (next.parsed.merchant && !description) setDescription(next.parsed.merchant);
      setScanItems(next.parsed.items.map((item) => newScanItemDraft(item.description, item.amountInCents, currency)));
      const incoming = chargeDraftsFromOcr(next.parsed.charges, currency)
        .filter((c) => c.kind !== "tip" && !charges.some((existing) => existing.kind === c.kind && existing.label === c.label));
      setCharges([...charges, ...incoming]);
      setMode("items");
      return;
    }
    setScan(next);
    setScanRole(next.parsed.isSignedSlip ? "signed_slip" : next.parsed.items.length > 0 ? "itemized" : "other");
    void hashFile(next.file).then(setScanHash);
    if (next.parsed.merchant) setDescription(next.parsed.merchant);
    if (next.parsed.totalInCents !== null) setAmount(minorToInputText(scanMinorFromOcr(next.parsed.totalInCents, currency), currency));
    setScanItems(next.parsed.items.map((item) => newScanItemDraft(item.description, item.amountInCents, currency)));
    setCharges(chargeDraftsFromOcr(next.parsed.charges, currency));
    if (next.parsed.items.length > 0) setMode("items");
    else if (next.parsed.isSignedSlip) setMode("equal");
  }

  async function proposeSlip(next: PendingScan) {
    const hash = await hashFile(next.file);
    const convert = (cents: number | null | undefined) =>
      cents === null || cents === undefined ? null : scanMinorFromOcr(cents, currency);
    setPendingSlip({
      scan: next,
      proposal: proposeSlipMerge({
        currentTotalInCents: amountCents ?? 0,
        currentTipInCents: tipChargeCents,
        serviceChargeInCents: serviceChargeCents,
        itemsSubtotalInCents: itemsSubtotalCents,
        slipTipInCents: convert(next.parsed.tipInCents),
        slipTotalInCents: convert(next.parsed.totalInCents),
        duplicateHash: hash === scanHash || hash === slipHash,
        merchantMismatch: Boolean(
          scan?.parsed.merchant && next.parsed.merchant &&
          scan.parsed.merchant.trim().toLowerCase() !== next.parsed.merchant.trim().toLowerCase(),
        ),
      }),
    });
    setSlipHash(hash);
  }

  function confirmSlip(useTip: boolean) {
    if (!pendingSlip) return;
    const { scan: slip, proposal } = pendingSlip;
    setSlipScan(slip);
    setPendingSlip(null);
    if (useTip && proposal.tipInCents !== null) {
      setCharges([
        ...charges.filter((c) => c.kind !== "tip"),
        { ...newChargeDraft("tip", "Tip", 0, currency, "slip"), amount: minorToInputText(proposal.tipInCents, currency) },
      ]);
    }
    if (proposal.totalInCents !== null) setAmount(minorToInputText(proposal.totalInCents, currency));
    else if (useTip && proposal.tipInCents !== null) {
      setAmount(minorToInputText((amountCents ?? 0) - tipChargeCents + proposal.tipInCents, currency));
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    if (scan) {
      formData.set("receipt", scan.file);
      formData.set("receiptRole", scanRole);
    }
    if (slipScan) formData.set("slipReceipt", slipScan.file);
    formData.set("scannedItems", JSON.stringify(validScanItems(scanItems, currency).map((item) => ({
      description: item.description.trim(),
      amountInCents: scanItemCents(item, currency),
      assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
    }))));
    formData.set("charges", JSON.stringify(validChargeDrafts(charges, currency)));
    formData.set("composition", "1");
    formData.set("splitValuesAll", JSON.stringify(rememberedValues()));
    startSaving(async () => {
      await addGroupExpenseForm(formData);
    });
  }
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
  const previewShares = (() => {
    if (amountCents !== null && amountCents > 0 && participantIds.length > 0) {
      try {
        const remembered = rememberedValues();
        return composeSplit({
          totalInCents: amountCents, mode, participantIds,
          values: mode === "exact" ? remembered.exact : mode === "percentage" ? remembered.percentage : remembered.shares,
          shareWeights: remembered.shares,
          items: validScanItems(scanItems, currency).map((item) => ({
            amountInCents: scanItemCents(item, currency),
            assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
          })),
          charges: validChargeDrafts(charges, currency),
        }).splits;
      } catch { /* fall through to generic preview */ }
    }
    return mode === "items" ? [] : splitPreview({ amountCents, mode, participantIds, values, currency }).shares;
  })();
  const previewById = new Map(
    previewShares.map((share) => [share.userId, share.amountOwedInCents]),
  );
  const coinShares = participantIds.map((id) => ({
    id,
    name: id === meId ? "You" : people.find((p) => p.id === id)?.name ?? "Someone",
    cents: previewById.get(id) ?? 0,
    isMe: id === meId,
  }));

  return (
    <form action={addGroupExpenseForm} onSubmit={handleSubmit} className="space-y-4">
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="composition" value="1" />
      <input type="hidden" name="charges" value={JSON.stringify(validChargeDrafts(charges, currency))} />
      <IdempotencyKeyField />
      {!scan ? (
        <ScanReceiptButton
          onScanned={applyScan}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-light/50 px-4 py-3 font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.99]"
        >
          <CameraIcon className="h-6 w-6" />
          Scan receipt
        </ScanReceiptButton>
      ) : (
        <div className="flex items-center gap-3 rounded-2xl bg-brand-light/50 p-3 text-sm">
          <p className="min-w-0 flex-1 font-semibold text-ink">
            {scanRole === "signed_slip" ? "Signed slip attached" : "Receipt attached"}
            {slipScan ? " + signed slip" : ""}
          </p>
          <button type="button" onClick={() => { setScan(null); setScanHash(null); }} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-sm font-semibold text-neutral-500 transition hover:bg-white hover:text-red-700 active:scale-95 md:min-h-0">
            Remove
          </button>
        </div>
      )}
      {pendingSlip && (
        <SlipMergeSheet
          proposal={pendingSlip.proposal}
          currentTotalCents={amountCents}
          currency={currency}
          onUseBoth={() => confirmSlip(true)}
          onUseTotalOnly={() => confirmSlip(false)}
          onCancel={() => setPendingSlip(null)}
        />
      )}
      {scan && !slipScan && scanRole !== "signed_slip" && (
        <ScanReceiptButton
          onScanned={(next) => void proposeSlip(next)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          <CameraIcon className="h-5 w-5" />
          Add signed slip
        </ScanReceiptButton>
      )}
      {scan && scanRole === "signed_slip" && !slipScan && (
        <ScanReceiptButton
          onScanned={applyScan}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          <CameraIcon className="h-5 w-5" />
          Add itemized receipt
        </ScanReceiptButton>
      )}
      <div>
        <Label htmlFor="group-expense-description">Description</Label>
        <Input id="group-expense-description" name="description" required maxLength={200} placeholder="Dinner, hotel, taxi…" value={description} onChange={(event) => setDescription(event.target.value)} aria-invalid={descriptionMissing && !amountMissing || undefined} aria-describedby={missingHint ? "group-save-hint" : undefined} />
      </div>
      <div>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
        <div>
          <Label htmlFor="group-expense-amount">Final total</Label>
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
            {members.filter((member) => !member.invited || member.id === paidById || participantIds.includes(member.id)).map((member) => (
              <option key={member.id} value={member.id}>
                {member.id === meId ? "You" : member.name}{member.invited ? " (invited)" : ""}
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
          participants={people.filter((person) => participantIds.includes(person.id))}
          totalCents={amountCents}
          currency={currency || baseCurrency}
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
        currency={currency || baseCurrency}
        mode={mode}
        participants={people.filter((person) => participantIds.includes(person.id))}
      />
      {mode !== "items" && (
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
      <div>
        <SubmitButton pendingLabel="Saving…" disabled={saving || !!validationError || !!missingHint} className="min-h-12 w-full sm:w-auto md:min-h-11">
          {saving ? "Saving…" : "Add expense"}
        </SubmitButton>
        {missingHint && <p id="group-save-hint" aria-live="polite" className="pt-1.5 text-xs font-medium text-neutral-500">{missingHint}</p>}
      </div>
    </form>
  );
}
