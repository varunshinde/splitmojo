import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getMyExpense } from "@/lib/data";
import { inItsGroup, isParty, mayManageBill } from "@/lib/expense-access";
import { formatMoney } from "@/lib/format";
import { flashText } from "@/lib/flash";
import { composeSplit, legacyItemizedBreakdown, type ChargeInput, type CompositionMode } from "@/lib/composition";
import { settlementsExistFor } from "@/lib/composition-server";
import { AddTipCard } from "@/components/AddTipCard";
import { addItemForm, applyItemizationForm, deleteItemForm, restoreExpenseForm, uploadReceiptForm } from "../../actions";
import { DeleteExpenseButton } from "@/components/DeleteExpenseButton";
import { ReceiptScanner } from "@/components/ReceiptScanner";
import { Button, Card, Input, Label } from "@/components/ui/ui";
import { amountStep } from "@/lib/currency";
import { LocalDate } from "@/components/LocalDate";
export const dynamic = "force-dynamic";
// Route param is the EXPENSE id; its receipt (if any) is itemized here.
// Access is scoped: only participants of the expense can view it (else 404).
export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const expense = await getMyExpense(me.id, id).catch(() => null);
  if (!expense) notFound();
  const participants = new Map<string, string>();
  participants.set(expense.paidBy.id, expense.paidBy.name);
  for (const s of expense.splits) participants.set(s.user.id, s.user.name);
  const participantIds = [...participants.keys()];
  const nameOf = (uid: string) => (uid === me.id ? "You" : participants.get(uid) ?? "Former participant");
  const assigneesOf = (it: { assignedToUserIds: string[]; assignedToUserId: string | null }) =>
    it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [];
  const itemsTotal = expense.items.reduce((s, it) => s + it.amountInCents, 0);
  const remainder = expense.amountInCents - itemsTotal;
  const mode = (expense.splitMode as CompositionMode | null) ?? (expense.items.length > 0 ? "items" : "equal");
  const chargeInputs: ChargeInput[] = expense.charges.map((c) => ({
    kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
    allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
    source: c.source as ChargeInput["source"],
  }));
  const chargesTotal = chargeInputs.reduce((a, c) => a + c.amountInCents, 0);
  const unaccounted = expense.amountInCents - itemsTotal - chargesTotal;
  // Preview of what "Apply itemization" would set (same math as the
  // action): proportional with charges, legacy equal remainder without.
  let preview: { userId: string; amountOwedInCents: number }[] | null = null;
  if (expense.items.length > 0) {
    try {
      const items = expense.items.map((it) => ({
        description: it.description, amountInCents: it.amountInCents, assignedToUserIds: assigneesOf(it),
      }));
      preview = (chargeInputs.length > 0
        ? composeSplit({ totalInCents: expense.amountInCents, mode: "items", participantIds, items, charges: chargeInputs })
        : legacyItemizedBreakdown(expense.amountInCents, items, participantIds)).splits;
    } catch {
      preview = null;
    }
  }
  const settlementsExist = await settlementsExistFor(expense);
  const isPayer = expense.paidById === me.id;
  const canEdit = mayManageBill(me.id, expense);
  const existingTipCents = expense.charges
    .filter((charge) => charge.kind === "tip")
    .reduce((sum, charge) => sum + charge.amountInCents, 0);
  return (
    <div className="space-y-4">
      <h1 className="break-words text-2xl font-bold">Receipt — {expense.description}</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      <p className="text-sm text-neutral-500">
        {formatMoney(expense.amountInCents, expense.currency)} · paid by {nameOf(expense.paidById)} · {expense.date.toISOString().slice(0, 10)}
        {!expense.voidedAt && <> · <Link className="font-medium text-brand hover:underline" href={`/expenses/${expense.id}/edit`}>{inItsGroup(me.id, expense) ? "Edit expense" : "View expense"}</Link></>}
      </p>
      {expense.voidedAt && (
        <div className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
          This expense was <strong>deleted</strong>{expense.voidedById ? <> by <strong>{expense.voidedById === me.id ? "you" : participants.get(expense.voidedById) ?? "a participant"}</strong></> : null} on <LocalDate iso={expense.voidedAt.toISOString()} /> — it no longer counts toward anyone&rsquo;s balances and does not appear in expense lists or search.
          {(isPayer || expense.voidedById === me.id) && (
            <form action={restoreExpenseForm} className="mt-2">
              <input type="hidden" name="expenseId" value={expense.id} />
              <Button type="submit" className="px-3 py-1.5 text-xs">Restore this expense</Button>
              <span className="ml-2 text-xs text-neutral-500">You can restore it. The receipt file was removed when it was deleted — you can upload it again after restoring.</span>
            </form>
          )}
        </div>
      )}

      {/* Receipt capture: upload a photo (mobile browsers offer the camera)
          or a PDF. The file stays private; only participants can open it. */}
      <Card>
        <h2 className="mb-2 font-semibold">Receipt photos</h2>
        {expense.receipts.length > 0 ? (
          <ul className="space-y-1 text-sm text-neutral-500">
            {expense.receipts.map((receipt) => (
              <li key={receipt.id}>
                <span className="font-medium text-ink">
                  {receipt.role === "signed_slip" ? "Signed slip" : receipt.role === "itemized" ? "Itemized receipt" : "Receipt"}
                </span>
                {" · "}
                <a className="font-medium text-brand underline" href={`/api/receipts/${receipt.id}`} target="_blank" rel="noreferrer">View image</a>
                {" "}· {(Number(receipt.fileSizeBytes) / 1024).toFixed(0)} KB · uploaded <LocalDate iso={receipt.uploadedAt.toISOString()} />
              </li>
            ))}
          </ul>
        ) : expense.receipt ? (
          <p className="text-sm text-neutral-500">
            <a className="font-medium text-brand underline" href={`/api/receipts/${expense.receipt.id}`} target="_blank" rel="noreferrer">View receipt image</a>
            {" "}· {(Number(expense.receipt.fileSizeBytes) / 1024).toFixed(0)} KB · uploaded <LocalDate iso={expense.receipt.uploadedAt.toISOString()} /> (full resolution, private — only expense participants can open it)
          </p>
        ) : (
          <p className="text-sm text-neutral-500">No receipt uploaded yet. Start from the real bill: add a photo of it, then itemize below. You can keep both the itemized receipt and the signed slip.</p>
        )}
        {!expense.voidedAt && canEdit && (
          <form action={uploadReceiptForm} encType="multipart/form-data" className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="expenseId" value={id} />
            <div>
              <Label htmlFor="receipt-role">Photo is</Label>
              <select id="receipt-role" name="role" defaultValue={expense.receipts.some((r) => r.role === "itemized") && !expense.receipts.some((r) => r.role === "signed_slip") ? "signed_slip" : "itemized"} className="min-h-11 rounded-lg border border-neutral-300 bg-white px-2 text-sm md:min-h-9">
                <option value="itemized">Itemized receipt</option>
                <option value="signed_slip">Signed slip</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <Label htmlFor="receipt-file">Upload photo</Label>
              <input id="receipt-file" name="receipt" type="file" accept="image/*,.pdf" capture="environment" required className="block max-w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-light file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-dark" />
            </div>
            <Button type="submit" variant="secondary">Save photo</Button>
            <p className="w-full text-xs text-neutral-400">Replacing one photo leaves the other untouched.</p>
          </form>
        )}
        {!expense.voidedAt && !canEdit && (
          <p className="mt-2 text-xs text-neutral-400">Only people in the group can add photos.</p>
        )}
        {!expense.voidedAt && canEdit && expense.receipt && (
          <ReceiptScanner expenseId={expense.id} receiptId={expense.receipt.id} currency={expense.currency} />
        )}
      </Card>

      {!expense.voidedAt && (
        <Card>
          <h2 className="mb-1 font-semibold">Bill composition</h2>
          <p className="mb-2 text-sm text-neutral-500">
            Split mode: <b className="text-ink">{mode}</b>. Tax and tip follow the split basis unless a charge says otherwise.
          </p>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-neutral-500">Items subtotal</span><b>{formatMoney(itemsTotal, expense.currency)}</b></div>
            {expense.charges.map((charge) => (
              <div key={charge.id} className="flex justify-between">
                <span className="text-neutral-500">{charge.label}{charge.allocation !== "inherit" ? ` (${charge.allocation})` : ""}</span>
                <b>{formatMoney(charge.amountInCents, expense.currency)}</b>
              </div>
            ))}
            {unaccounted !== 0 && (
              <div className="flex justify-between">
                <span className="text-neutral-500">Unaccounted difference</span>
                <b className={unaccounted < 0 ? "text-red-700" : ""}>{formatMoney(unaccounted, expense.currency)}</b>
              </div>
            )}
            <div className="flex justify-between border-t border-neutral-200 pt-1">
              <span className="font-medium">Final total</span>
              <b>{formatMoney(expense.amountInCents, expense.currency)}</b>
            </div>
          </div>
          <div className="mt-3 divide-y divide-neutral-100">
            {expense.splits.map((split) => (
              <div key={split.userId} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5 text-sm">
                <span className="font-medium">{nameOf(split.userId)}</span>
                <span className="text-xs text-neutral-500">
                  items {formatMoney(split.itemsInCents, expense.currency)} · tax {formatMoney(split.taxInCents, expense.currency)} · tip {formatMoney(split.tipInCents, expense.currency)}
                  {split.feesInCents !== 0 && <> · fees {formatMoney(split.feesInCents, expense.currency)}</>}
                  {split.discountsInCents !== 0 && <> · discounts {formatMoney(split.discountsInCents, expense.currency)}</>}
                  {split.unaccountedInCents !== 0 && <> · unaccounted {formatMoney(split.unaccountedInCents, expense.currency)}</>}
                </span>
                <b>{formatMoney(split.amountOwedInCents, expense.currency)}</b>
              </div>
            ))}
          </div>
          {canEdit ? (
            <p className="mt-2 text-sm">
              <Link className="font-medium text-brand hover:underline" href={`/expenses/${expense.id}/edit`}>
                Edit items, charges, mode or total
              </Link>
            </p>
          ) : (
            <p className="mt-2 text-xs text-neutral-400">
              Only people in the group can change this expense.
            </p>
          )}
        </Card>
      )}

      {!expense.voidedAt && (
        <Card id="add-tip">
          <h2 className="mb-1 font-semibold">{existingTipCents > 0 ? "Tip" : "Add tip"}</h2>
          {canEdit ? (
            <>
          <p className="mb-3 text-sm text-neutral-500">
            {existingTipCents > 0
              ? "A tip is already included. Add more only if you mean to, or replace it."
              : "Saved before the tip was known? Add it here — no receipt photo needed. The total and shares update together, with a preview first."}
          </p>
          <AddTipCard
            expenseId={expense.id}
            currency={expense.currency}
            totalInCents={expense.amountInCents}
            itemsSubtotalCents={itemsTotal}
            mode={mode}
            participants={expense.splits.map((split) => ({
              id: split.userId, name: nameOf(split.userId), owedInCents: split.amountOwedInCents,
            }))}
            items={expense.items.map((it) => ({ amountInCents: it.amountInCents, assignedToUserIds: assigneesOf(it) }))}
            splitValues={(expense.splitValues ?? null) as Record<string, number> | null}
            version={expense.version}
            settlementsExist={settlementsExist}
            meId={me.id}
            existingTipCents={existingTipCents}
            charges={chargeInputs}
          />
            </>
          ) : (
            <p className="text-sm text-neutral-500">
              {existingTipCents > 0
                ? <>Tip included: <b className="text-ink">{formatMoney(existingTipCents, expense.currency)}</b>. </>
                : "No tip has been added yet. "}
              Only people in the group can add or change it.
            </p>
          )}
        </Card>
      )}

      {/* Itemization: every line item, assigned to exactly who shared it. */}
      <Card>
        <h2 className="mb-1 font-semibold">Items on this bill</h2>
        {expense.items.length === 0 ? (
          <p className="text-sm text-neutral-500">No items yet. Add the lines from the bill below — assign each one to the people who shared it, and SplitMojo works out the rest.</p>
        ) : (
          <>
            {preview && (
              <div className="mb-3 flex flex-wrap gap-2">
                {preview.map((s) => (
                  <span key={s.userId} className="rounded-full bg-app px-3 py-1 text-xs font-medium text-neutral-600">
                    {nameOf(s.userId)}: <b className="text-neutral-800">{formatMoney(s.amountOwedInCents, expense.currency)}</b>
                  </span>
                ))}
                <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-medium text-brand-dark">running totals if itemization is applied</span>
              </div>
            )}
            <div className="divide-y divide-neutral-100">
              {expense.items.map((it) => {
                const assignees = assigneesOf(it);
                return (
                  <div key={it.id} className="flex min-h-11 items-center gap-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{it.description}</span>
                      <span className="block text-xs text-neutral-500">{assignees.length === 0 ? "Shared by everyone" : `Shared by ${assignees.map(nameOf).join(", ")}`}</span>
                    </span>
                    <b>{formatMoney(it.amountInCents, expense.currency)}</b>
                    {!expense.voidedAt && canEdit && (
                      <form action={deleteItemForm}>
                        <input type="hidden" name="expenseId" value={id} />
                        <input type="hidden" name="itemId" value={it.id} />
                        <button type="submit" title="Remove item" aria-label="Remove item" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-neutral-300 hover:text-red-500 md:min-h-0 md:min-w-0">✕</button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between border-t border-neutral-200 pt-2 text-sm">
              <span className="text-neutral-500">Items total</span>
              <b>{formatMoney(itemsTotal, expense.currency)}</b>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-neutral-500">{remainder >= 0 ? "Not itemized (tax, tip, extras — see composition above)" : "Items exceed the bill by"}</span>
              <b className={remainder < 0 ? "text-red-700" : ""}>{formatMoney(Math.abs(remainder), expense.currency)}</b>
            </div>
          </>
        )}
      </Card>

      {!expense.voidedAt && canEdit && (
        <Card>
          <h2 className="mb-2 font-semibold">Add item</h2>
          <form action={addItemForm} className="space-y-3">
            <input type="hidden" name="expenseId" value={id} />
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-full min-w-0 flex-1 sm:min-w-44"><Label>Description</Label><Input name="description" required maxLength={200} placeholder="e.g. Beef shawarma flatbread" /></div>
              <div><Label>Amount</Label><Input name="amount" type="number" step={amountStep(expense.currency)} min="0" required className="w-28" /></div>
              <Button type="submit">Add item</Button>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-medium">Who shared it?</div>
              <div className="flex flex-wrap gap-1.5">
                {participantIds.map((uid) => (
                  <label key={uid} className="cursor-pointer">
                    <input type="checkbox" name="assignedToUserIds" value={uid} className="peer sr-only" />
                    <span className="inline-flex min-h-11 items-center rounded-full bg-app px-3 py-1.5 text-sm font-medium text-neutral-600 ring-1 ring-neutral-200 transition peer-checked:bg-brand peer-checked:text-onbrand peer-checked:ring-brand md:min-h-0">{nameOf(uid)}</span>
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-neutral-400">Leave everyone unchecked to split the item across the whole group.</p>
            </div>
          </form>
        </Card>
      )}

      {!expense.voidedAt && expense.items.length > 0 && (
        <Card>
          <h2 className="mb-1 font-semibold">Apply itemization to the split</h2>
          <p className="mb-3 text-sm text-neutral-500">
            Applying itemization rewrites what each person owes: every item goes to the people who shared it, and tax/tip charges follow what each person ordered. A legacy expense with no charge lines keeps its previous equal-remainder amounts exactly.
            {remainder < 0 && <span className="font-medium text-red-700"> The items add up to more than the bill — the gap becomes an explicit unaccounted difference you can resolve on the edit page.</span>}
          </p>
          {canEdit ? (
            <form action={applyItemizationForm}>
              <input type="hidden" name="expenseId" value={id} />
              <Button type="submit">Apply itemized split</Button>
            </form>
          ) : (
            <p className="text-xs text-neutral-400">Only people in the group can apply the itemization.</p>
          )}
        </Card>
      )}

      {!expense.voidedAt && isParty(me.id, expense) && (
      <Card>
        <h2 className="mb-1 font-semibold">Delete this expense</h2>
        <p className="mb-3 text-sm text-neutral-500">Deleting removes the expense from expense lists and search, stops it counting toward balances for everyone, removes its receipt file, and records the change in activity. The payer or deleter can restore it later, but the receipt does not come back.</p>
        <DeleteExpenseButton expenseId={id} description={expense.description} amountInCents={expense.amountInCents} currency={expense.currency} paidByMe={isPayer} hasReceipt={!!expense.receiptId} variant="card" />
      </Card>
      )}
    </div>
  );
}
