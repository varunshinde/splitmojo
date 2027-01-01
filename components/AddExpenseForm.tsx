"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { addExpenseForm } from "@/app/actions";
import { CategorySelect } from "./CategorySelect";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { SplitModePicker, SplitParticipantRows, splitValidationError, type SplitMode } from "./SplitControls";
import { Input, Label, selectClass } from "./ui/ui";
import { SubmitButton } from "./SubmitButton";
import { IdempotencyKeyField } from "./IdempotencyKeyField";
import { CameraIcon, ScanReceiptButton } from "./ScanReceipt";
import {
  ScannedItems, newScanItemDraft, scanItemCents, scanItemsError, scanMinorFromOcr, validScanItems,
  type ScanItemDraft,
} from "./ScannedItems";
import { amountStep, minorToInputText } from "@/lib/currency";
import { amountParseError, tryParseAmountCents } from "@/lib/validate";
import { takePendingScan, type PendingScan } from "@/lib/scan-handoff";
import { SplitCoinPreview, type SplitCoinShare } from "./SplitCoinPreview";
import { CurrencySelect } from "./CurrencySelect";
import { splitPreview } from "@/lib/split-preview";
import { localToday } from "@/lib/local-date";
import { itemizedSplits } from "@/lib/splits";

/** Receipt thumbnail drawn to a canvas straight from the File — no
 *  object-URL <img src>, so no DOM-text-to-HTML surface at all. */
function ReceiptThumb({ file }: { file: File }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    createImageBitmap(file)
      .then((bitmap) => {
        if (cancelled) { bitmap.close(); return; }
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) { bitmap.close(); return; }
        const side = Math.min(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
        bitmap.close();
      })
      .catch(() => { /* thumbnail is decorative; the file still saves */ });
    return () => { cancelled = true; };
  }, [file]);
  return <canvas ref={canvasRef} width={112} height={112} aria-label="Scanned receipt" className="h-14 w-14 shrink-0 rounded-lg bg-white object-cover" />;
}

interface Person { id: string; name: string; email?: string; isPlaceholder?: boolean; pending?: boolean }
interface GroupOpt { id: string; name: string; baseCurrency: string; members: Person[] }

export function AddExpenseForm({
  me, friends, groups, preselectedFriendId, preselectedGroupId,
}: {
  me: Person & { defaultCurrency?: string };
  friends: Person[];
  groups: GroupOpt[];
  preselectedFriendId?: string;
  /** Contextual entry (group page scan/add pair): open in group
   *  context with this group chosen. */
  preselectedGroupId?: string;
}) {
  const preselectedGroup = preselectedGroupId
    ? groups.find((g) => g.id === preselectedGroupId)
    : undefined;
  const [context, setContext] = useState<"friends" | "group">(preselectedGroup ? "group" : "friends");
  const [groupId, setGroupId] = useState(preselectedGroup?.id ?? groups[0]?.id ?? "");
  const [friendParticipantIds, setFriendParticipantIds] = useState<string[]>(
    preselectedFriendId ? [me.id, preselectedFriendId] : [me.id],
  );
  const [groupParticipantIds, setGroupParticipantIds] = useState<string[]>(
    () => (preselectedGroup ?? groups[0])?.members.map((member) => member.id) ?? [],
  );
  const [paidById, setPaidById] = useState(me.id);
  const [mode, setMode] = useState<SplitMode>("equal");
  const [exactValues, setExactValues] = useState<Record<string, string>>({});
  const [percentageValues, setPercentageValues] = useState<Record<string, string>>({});
  const [shareValues, setShareValues] = useState<Record<string, string>>({});
  // Scan-first state: prefilled fields stay fully editable; the photo and
  // scanned items ride along on save (see handleSubmit).
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  // #282: the context you add in owns the default currency — a group
  // page entry opens in the group's base currency, not the user's.
  const [currency, setCurrency] = useState(
    preselectedGroup?.baseCurrency ?? me.defaultCurrency ?? "USD",
  );
  const [pickedCurrency, setPickedCurrency] = useState(false);
  const [date, setDate] = useState(() => localToday());
  const [scan, setScan] = useState<PendingScan | null>(null);
  const [scanItems, setScanItems] = useState<ScanItemDraft[]>([]);
  const [useItemSplit, setUseItemSplit] = useState(false);
  const [saving, startSaving] = useTransition();

  function applyScan(next: PendingScan) {
    setScan(next);
    if (next.parsed.merchant) setDescription(next.parsed.merchant);
    if (next.parsed.totalInCents !== null) setAmount(minorToInputText(scanMinorFromOcr(next.parsed.totalInCents, currency), currency));
    if (next.parsed.date) setDate(next.parsed.date);
    // Scanned line items become individual editable rows, assigned to
    // everyone by default; item splitting starts on so assignments
    // actually drive who owes what (toggle in the items section).
    setScanItems(next.parsed.items.map((item) => newScanItemDraft(item.description, item.amountInCents, currency)));
    setUseItemSplit(next.parsed.items.length > 0);
  }

  // Pick up a scan started from the tab bar / header / action cluster.
  useEffect(() => {
    const pending = takePendingScan();
    if (pending) applyScan(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function removeScan() {
    setScan(null);
    // Reviewed item rows stay — removing the photo shouldn't discard
    // edits the user already made to them.
  }

  // With a scanned photo/items attached, submit manually so the File
  // travels with the form (it is uploaded only now, on save — never
  // before). Without a scan, the plain server-action submit runs.
  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (!scan && scanItems.length === 0) return;
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    if (scan) formData.set("receipt", scan.file);
    const itemsToSave = validScanItems(scanItems, currency).map((item) => ({
      description: item.description.trim(),
      amountInCents: scanItemCents(item, currency),
      assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
    }));
    if (itemsToSave.length > 0) {
      formData.set("scannedItems", JSON.stringify(itemsToSave));
      if (useItemSplit) formData.set("useItemSplit", "1");
    }
    startSaving(async () => {
      await addExpenseForm(formData);
    });
  }

  const group = groups.find((g) => g.id === groupId);
  const candidates: Person[] = useMemo(() => {
    if (context === "group") return group?.members ?? [];
    return [me, ...friends];
  }, [context, group, friends, me]);
  const participantIds = context === "group" ? groupParticipantIds : friendParticipantIds;
  const setParticipantIds = context === "group" ? setGroupParticipantIds : setFriendParticipantIds;
  // A pending friend can be split with, but is never offered as payer
  // from outside the split (#226): that silently created a balance owed
  // to someone whose request was never accepted. Accepted friends (and
  // you) may still pay without sharing.
  const payerOptions = candidates.filter(
    (p) => !p.pending || participantIds.includes(p.id),
  );
  const effectivePayer = payerOptions.some((p) => p.id === paidById)
    ? paidById
    : payerOptions.some((p) => p.id === me.id)
      ? me.id
      : (payerOptions[0]?.id ?? me.id);
  const payerPerson = payerOptions.find((p) => p.id === effectivePayer);
  const pickerPeople: PickerPerson[] = candidates.map((person) => ({
    id: person.id,
    name: person.id === me.id ? "You" : person.name,
    email: person.email,
    note: person.isPlaceholder ? "invited" : person.pending ? "request pending" : undefined,
  }));
  const amountCents = tryParseAmountCents(amount, currency);
  const amountError = amountParseError(amount, currency);
  const values = mode === "exact" ? exactValues : mode === "percentage" ? percentageValues : shareValues;
  const setValues = mode === "exact" ? setExactValues : mode === "percentage" ? setPercentageValues : setShareValues;
  const itemSplitActive = useItemSplit && scanItems.length > 0;
  const validationError = amountError ?? (itemSplitActive
    ? scanItemsError({ items: scanItems, totalCents: amountCents, participantCount: participantIds.length, currency })
    : splitValidationError({ amountCents, mode, participantIds, values, currency }));
  const contextError = context === "group" && !group ? "Choose a group first." : null;
  // #341: description gates Save exactly like amount does. Before, an
  // amount-only form showed a full-strength Save that failed silently
  // on the native required check, while description-only disabled Save
  // with no reason. One hint under Save names what is missing.
  const descriptionMissing = description.trim() === "";
  const amountMissing = amount.trim() === "";
  const missingHint = descriptionMissing && amountMissing
    ? "Add a description and an amount to save."
    : descriptionMissing
      ? "Add a description to save."
      : amountMissing
        ? "Add an amount to save."
        : null;
  // #343: a future date is almost always a picker typo, and it moves
  // balances the moment it saves. Block it in this form (max=today on
  // the input plus this reason for typed/scan-prefilled dates); the
  // API still accepts future dates, so no client contract breaks.
  const futureDate = date !== "" && date > localToday();
  // #345: sole participant who is also the payer moves no balance and
  // used to save into invisibility. Say so before saving. A sole
  // participant with a different payer is a real debt, no hint there.
  const soloSelfPaid = participantIds.length === 1 && participantIds[0] === effectivePayer;
  const saveBlocked = saving || !!contextError || !!missingHint || futureDate || !!validationError;
  // #342: the line under Save never duplicates a field error. Amount
  // errors sit under Amount, split errors under the split rows; this
  // line carries only context, future-date, and missing-field reasons.
  const itemError = itemSplitActive ? validationError : null;
  const saveHint = contextError ?? (futureDate ? "Date can't be in the future." : missingHint ?? itemError);

  // Segmented-coin preview shares: itemized split when active, else the
  // same splitPreview the participant rows use, so coin and rows agree.
  const coinShares: SplitCoinShare[] = (() => {
    const nameOf = (id: string) => (id === me.id ? "You" : pickerPeople.find((p) => p.id === id)?.name ?? "Someone");
    let shares: { userId: string; amountOwedInCents: number }[] = [];
    if (itemSplitActive && amountCents !== null && amountCents > 0 && participantIds.length > 0) {
      try {
        shares = itemizedSplits(
          amountCents,
          validScanItems(scanItems, currency).map((item) => ({
            amountInCents: scanItemCents(item, currency),
            assignedToUserIds: item.assignedIds.filter((id) => participantIds.includes(id)),
          })),
          participantIds,
        );
      } catch {
        shares = [];
      }
    } else {
      shares = splitPreview({ amountCents, mode, participantIds, values, currency }).shares;
    }
    const byId = new Map(shares.map((share) => [share.userId, share.amountOwedInCents]));
    return participantIds.map((id) => ({
      id,
      name: nameOf(id),
      cents: byId.get(id) ?? 0,
      isMe: id === me.id,
    }));
  })();

  // The currency follows the group or friends only until there is an
  // amount in it, or the user picked one: 5000 yen must never turn into
  // 5000 dollars.
  function followCurrency(next: string) {
    if (pickedCurrency || amount.trim() !== "" || scanItems.length > 0) return;
    setCurrency(next);
  }

  function chooseGroup(nextGroupId: string) {
    const nextGroup = groups.find((g) => g.id === nextGroupId);
    setGroupId(nextGroupId);
    setGroupParticipantIds(nextGroup?.members.map((member) => member.id) ?? []);
    if (nextGroup) followCurrency(nextGroup.baseCurrency);
  }

  return (
    <form action={addExpenseForm} onSubmit={handleSubmit} className="space-y-5 pb-28 md:pb-0">
      <input type="hidden" name="context" value={context} />
      <IdempotencyKeyField />
      {scan ? (
        <div className="flex items-center gap-3 rounded-2xl bg-brand-light/50 p-3">
          <ReceiptThumb file={scan.file} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-ink">Receipt attached</p>
            <p className="text-neutral-600">
              {scan.ocrFailed
                ? "We couldn't read that photo — enter the details below. The photo still saves with the expense."
                : scan.parsed.totalInCents === null
                  ? "Couldn't read the total — enter it below. The photo saves with the expense."
                  : "Check the amount and details below — the photo saves with the expense."}
              {scan.parsed.items.length > 0 && <> {scan.parsed.items.length} item{scan.parsed.items.length === 1 ? "" : "s"} read — review and assign them below.</>}
            </p>
            {effectivePayer !== me.id && (
              <p className="mt-1 font-medium text-owe">Heads up: the photo only attaches when you are the payer.</p>
            )}
          </div>
          <button type="button" onClick={removeScan} className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-sm font-semibold text-neutral-500 transition duration-150 hover:bg-white hover:text-red-700 active:scale-95 md:min-h-0">
            Remove
          </button>
        </div>
      ) : (
        <ScanReceiptButton
          onScanned={applyScan}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-light/50 px-4 py-3 font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.99]"
        >
          <CameraIcon className="h-6 w-6" />
          Scan receipt
          <span className="hidden text-sm font-normal text-neutral-500 sm:inline">— snap the bill, we fill this in</span>
        </ScanReceiptButton>
      )}

      <div>
        <Label>Expense for</Label>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1" role="group" aria-label="Expense context">
          <button type="button" aria-pressed={context === "friends"} onClick={() => { if (context !== "friends") { setContext("friends"); followCurrency(me.defaultCurrency ?? "USD"); } }} className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition active:scale-[0.98] md:min-h-9 ${context === "friends" ? "bg-raised text-ink shadow-sm" : "text-neutral-500 hover:text-ink"}`}>Friends</button>
          <button type="button" aria-pressed={context === "group"} onClick={() => { if (context !== "group") { setContext("group"); const g = groups.find((x) => x.id === groupId); if (g) followCurrency(g.baseCurrency); } }} className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition active:scale-[0.98] md:min-h-9 ${context === "group" ? "bg-raised text-ink shadow-sm" : "text-neutral-500 hover:text-ink"}`}>A group</button>
        </div>
        {context === "group" && (
          groups.length === 0 ? (
            <p className="mt-2 text-sm text-neutral-500">You have no groups yet — create one from the Groups page, or split with friends instead.</p>
          ) : (
            <div className="mt-3">
              <Label htmlFor="groupId">Group</Label>
              <select id="groupId" name="groupId" value={groupId} onChange={(e) => chooseGroup(e.target.value)} className={`${selectClass} w-full`}>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
          )
        )}
      </div>

      {(context === "friends" || group) && (
        <ParticipantPicker
          label="Split between"
          people={pickerPeople}
          selectedIds={participantIds}
          onChange={setParticipantIds}
          name="participantIds"
          placeholder={context === "group" ? "Select group members" : "Add friends"}
          emptyText={context === "friends" && friends.length === 0 ? "No friends yet — add one by email from the Friends page first." : undefined}
        />
      )}
      {soloSelfPaid && (
        <p className="-mt-3 text-sm text-neutral-500">
          Only {effectivePayer === me.id ? "you are" : `${payerPerson?.name ?? "one person"} is`} in this split, so no one will owe anything.
        </p>
      )}

      <div><Label htmlFor="description">Description</Label><Input id="description" name="description" required maxLength={200} placeholder="Dinner, rent, taxi…" value={description} onChange={(e) => setDescription(e.target.value)} aria-invalid={descriptionMissing && !amountMissing || undefined} aria-describedby={missingHint ? "save-hint" : undefined} /></div>

      <div>
        {/* #344: Currency gets the larger share so "USD - US Dollar"
            reads in full; Amount is a short right-aligned number. */}
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
          <div><Label htmlFor="amount">Amount</Label><Input id="amount" name="amount" type="number" inputMode="decimal" step={amountStep(currency)} min={amountStep(currency)} required placeholder={minorToInputText(0, currency)} value={amount} onChange={(e) => setAmount(e.target.value)} className="text-right tabular-nums" aria-invalid={!!amountError || undefined} aria-describedby={amountError ? "amount-error" : undefined} /></div>
          <div><Label htmlFor="currency">Currency</Label><CurrencySelect id="currency" name="currency" value={currency} onChange={(code) => { setCurrency(code); setPickedCurrency(true); }} align="right" /></div>
        </div>
        {amountError && <p id="amount-error" aria-live="polite" className="mt-1.5 text-sm font-medium text-owe">{amountError}</p>}
      </div>
      <SplitCoinPreview shares={coinShares} amountCents={amountCents} currency={currency || "USD"} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><Label htmlFor="paidById">Paid by</Label>
          <select id="paidById" name="paidById" value={effectivePayer} onChange={(e) => setPaidById(e.target.value)} className={`${selectClass} w-full`}>
            {payerOptions.map((p) => <option key={p.id} value={p.id}>{p.id === me.id ? "You" : p.name}{p.pending ? " (request pending)" : p.isPlaceholder ? " (invited)" : ""}</option>)}
          </select>
          {payerPerson && !participantIds.includes(effectivePayer) && (
            <p className="mt-1.5 text-xs text-neutral-500">
              {effectivePayer === me.id ? "You paid" : `${payerPerson.name} paid`} and {effectivePayer === me.id ? "are" : "is"} not in the split — everyone in the split owes {effectivePayer === me.id ? "you" : payerPerson.name}.
            </p>
          )}
          {payerPerson?.pending && (
            <p className="mt-1.5 text-xs text-neutral-500">
              {payerPerson.name} has not accepted your friend request yet — saving still records this balance.
            </p>
          )}
          </div>
        <div><Label htmlFor="date">Date</Label><Input id="date" name="date" type="date" max={localToday()} value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={futureDate || undefined} /></div>
      </div>
      <div><Label htmlFor="category">Category</Label><CategorySelect id="category" /></div>

      {scan && scanItems.length === 0 ? (
        <button
          type="button"
          onClick={() => { setScanItems([newScanItemDraft()]); setUseItemSplit(true); }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-dark transition duration-150 hover:bg-brand-light active:scale-[0.98] md:min-h-9"
        >
          Add items manually
        </button>
      ) : scanItems.length > 0 && (
        <ScannedItems
          items={scanItems}
          onItemsChange={(next) => { setScanItems(next); if (next.length === 0) setUseItemSplit(false); }}
          participants={pickerPeople.filter((person) => participantIds.includes(person.id))}
          totalCents={amountCents}
          currency={currency || "USD"}
          useItemSplit={useItemSplit}
          onUseItemSplitChange={setUseItemSplit}
        />
      )}

      {!itemSplitActive && <SplitModePicker mode={mode} onChange={setMode} />}
      {!itemSplitActive && (
      <SplitParticipantRows
        people={pickerPeople}
        selectedIds={participantIds}
        mode={mode}
        amountCents={amountCents}
        currency={currency || "USD"}
        values={values}
        onValuesChange={setValues}
        payerId={effectivePayer}
        meId={me.id}
      />
      )}

      <div><Label htmlFor="notes">Notes (optional)</Label><Input id="notes" name="notes" maxLength={1000} /></div>
      <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 rounded-2xl bg-white/95 p-2 shadow-lg ring-1 ring-neutral-200 backdrop-blur md:static md:bg-transparent md:p-0 md:shadow-none md:ring-0">
        <SubmitButton pendingLabel="Saving…" disabled={saveBlocked} className="min-h-12 w-full py-2.5 md:min-h-11">
          {saving ? "Saving…" : "Save expense"}
        </SubmitButton>
        {saveHint && <p id="save-hint" aria-live="polite" className={`px-1 pt-1.5 text-center text-xs font-medium md:text-left ${contextError || futureDate || (itemError && saveHint === itemError) ? "text-owe" : "text-neutral-500"}`}>{saveHint}</p>}
      </div>
    </form>
  );
}
