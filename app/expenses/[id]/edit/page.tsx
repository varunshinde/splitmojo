import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getExpenseHistory, getMyExpense } from "@/lib/data";
import { inItsGroup, inviteeNames, isParty } from "@/lib/expense-access";
import { LocalDateTime } from "@/components/LocalDate";
import { restoreExpenseForm } from "@/app/actions";
import { Button, Card } from "@/components/ui/ui";
import { EditExpenseForm } from "@/components/EditExpenseForm";
import { DeleteExpenseButton } from "@/components/DeleteExpenseButton";
import { flashText } from "@/lib/flash";
import { settlementsExistFor } from "@/lib/composition-server";
import { formatMoney } from "@/lib/format";
import { moveOptions } from "@/lib/expense-move";
import { MoveExpenseCard } from "@/components/MoveExpenseCard";

export const dynamic = "force-dynamic";

/**
 * The expense edit page — one path for group and friend expenses.
 * Everyone the expense involves can change all of it. Only someone who
 * has left the expense's group sees the breakdown read-only.
 */
export default async function EditExpensePage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const expense = await getMyExpense(me.id, id).catch(() => null);
  if (!expense) notFound();

  const backHref = expense.groupId ? `/groups/${expense.groupId}?tab=expenses` : "/dashboard";

  if (expense.voidedAt) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Link href={backHref} className="text-sm text-brand-dark hover:underline">← Back</Link>
        <Card className="p-6">
          <h1 className="text-lg font-bold text-ink">This expense is deleted</h1>
          <p className="mt-1 text-sm text-neutral-600">
            &ldquo;{expense.description}&rdquo; was deleted and no longer counts toward balances or appears in
            expense lists, so it can&apos;t be edited. {expense.paidById === me.id || expense.voidedById === me.id ? "You can restore it — the receipt file does not come back, but the expense counts and appears again." : "Only the payer or the person who deleted it can restore it."}
          </p>
          {(expense.paidById === me.id || expense.voidedById === me.id) && (
            <form action={restoreExpenseForm} className="mt-4">
              <input type="hidden" name="expenseId" value={expense.id} />
              <Button type="submit">Restore this expense</Button>
            </form>
          )}
        </Card>
      </div>
    );
  }

  const { splits } = expense;
  const history = await getExpenseHistory(me.id, id);
  const hasItems = expense.items.length > 0;
  const splitByUser = new Map(splits.map((s) => [s.userId, s.amountOwedInCents]));

  // People who may appear on this expense: existing parties always; plus
  // the group's members and the people invited to it (group) or my
  // accepted/pending friends (friend expense).
  const people = new Map<string, { id: string; name: string; email?: string; note?: string }>();
  for (const user of [expense.paidBy, ...splits.map((s) => s.user)]) people.set(user.id, { id: user.id, name: user.name, email: user.email });
  if (expense.groupId) {
    const members = await prisma.groupMember.findMany({
      where: { groupId: expense.groupId, status: { in: ["MEMBER", "INVITED"] } },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    const label = await inviteeNames(me.id, members);
    for (const m of members) people.set(m.userId, { ...label(m.user), note: m.status === "INVITED" ? "invited" : undefined });
  } else {
    const rows = await prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
      include: {
        userA: { select: { id: true, name: true, email: true } },
        userB: { select: { id: true, name: true, email: true } },
      },
    });
    for (const r of rows) {
      const other = r.userAId === me.id ? r.userB : r.userA;
      people.set(other.id, { ...other, note: r.status === "PENDING" ? "request pending" : undefined });
    }
  }
  if (!people.has(me.id)) people.set(me.id, { id: me.id, name: me.name, email: me.email });
  const peopleList = [...people.values()].sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name)));

  const canEdit = inItsGroup(me.id, expense);
  const move = expense.groupId ? null : await moveOptions(me, expense.id);
  const existingTipCents = expense.charges
    .filter((charge) => charge.kind === "tip")
    .reduce((sum, charge) => sum + charge.amountInCents, 0);
  const amounts = splits.map((s) => s.amountOwedInCents);
  const looksEqual = amounts.length > 0 && Math.max(...amounts) - Math.min(...amounts) <= 1;
  const defaultMode = looksEqual ? "equal" : "exact";
  const errorText = sp.error ? flashText(sp.error, "error") : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={backHref} className="text-sm text-brand-dark hover:underline">← Back</Link>
      <h1 className="text-xl font-bold text-ink">{canEdit ? "Edit expense" : "Expense details"}</h1>
      {errorText && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorText}</div>}
      {canEdit ? (
        <>
          <p className="text-sm text-neutral-500">
            Everyone on this expense can edit it, and everyone is told about a change. Receipt photos live on the{" "}
            <Link href={`/receipts/${expense.id}`} className="font-medium text-brand hover:underline">receipt page</Link>.
          </p>
          <p>
            <Link
              href={`/receipts/${expense.id}#add-tip`}
              className="inline-flex min-h-11 items-center rounded-full bg-brand-light px-4 text-sm font-semibold text-brand-dark transition hover:underline active:scale-[0.98] md:min-h-9"
            >
              {existingTipCents > 0
                ? `Tip included (${formatMoney(existingTipCents, expense.currency)}) — add more or replace`
                : "Add tip — no receipt photo needed"}
            </Link>
          </p>
        </>
      ) : (
        <p className="text-sm text-neutral-500">
          You can view the full breakdown. Only people in the group can change it.
        </p>
      )}
      {canEdit ? (
      <Card>
        <EditExpenseForm
          expense={{
            id: expense.id,
            description: expense.description,
            amountInCents: expense.amountInCents,
            currency: expense.currency,
            category: expense.category,
            dateISO: expense.date.toISOString().slice(0, 10),
            notes: expense.notes,
            paidById: expense.paidById,
          }}
          people={peopleList}
          partyIds={splits.map((split) => split.userId)}
          splitByUser={Object.fromEntries(splitByUser)}
          defaultMode={defaultMode}
          hasItems={hasItems}
          initialItems={expense.items.map((it) => ({
            description: it.description,
            amountInCents: it.amountInCents,
            assignedToUserIds: it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
          }))}
          initialCharges={expense.charges}
          splitMode={expense.splitMode}
          splitValues={(expense.splitValues ?? null) as Record<string, number> | null}
          version={expense.version}
          settlementsExist={await settlementsExistFor(expense)}
          backHref={backHref}
          meId={me.id}
        />
      </Card>
      ) : (
        <Card>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between gap-3"><span className="text-neutral-500">Description</span><b className="text-right">{expense.description}</b></div>
            <div className="flex justify-between gap-3"><span className="text-neutral-500">Final total</span><b>{formatMoney(expense.amountInCents, expense.currency)}</b></div>
            <div className="flex justify-between gap-3"><span className="text-neutral-500">Paid by</span><b>{expense.paidBy.name}</b></div>
            <div className="flex justify-between gap-3"><span className="text-neutral-500">Date</span><b>{expense.date.toISOString().slice(0, 10)}</b></div>
            {expense.items.length > 0 && (
              <div className="flex justify-between gap-3">
                <span className="text-neutral-500">Items subtotal</span>
                <b>{formatMoney(expense.items.reduce((sum, item) => sum + item.amountInCents, 0), expense.currency)}</b>
              </div>
            )}
            {expense.charges.map((charge) => (
              <div key={charge.id} className="flex justify-between gap-3">
                <span className="text-neutral-500">{charge.label}</span>
                <b>{formatMoney(charge.amountInCents, expense.currency)}</b>
              </div>
            ))}
          </div>
          <div className="mt-3 divide-y divide-neutral-100">
            {splits.map((split) => (
              <div key={split.userId} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5 text-sm">
                <span className="font-medium">{split.userId === me.id ? "You" : split.user.name}</span>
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
          <p className="mt-3 text-sm">
            <Link href={`/receipts/${expense.id}`} className="font-medium text-brand hover:underline">
              View receipt and breakdown
            </Link>
          </p>
        </Card>
      )}
      {move && <MoveExpenseCard expenseId={expense.id} options={move} />}
      {history.length > 0 && (
        <Card className="p-6">
          <h2 className="mb-1 font-semibold">History</h2>
          <ul className="divide-y divide-neutral-100">
            {history.map((line) => (
              <li key={line.id} className="flex flex-col py-2 text-sm">
                <span className="break-words text-ink">{line.text}</span>
                <span className="text-[13px] tabular-nums text-neutral-400"><LocalDateTime iso={line.createdAt.toISOString()} /></span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {isParty(me.id, expense) && (
      <Card className="p-6">
        <h2 className="mb-1 font-semibold">Delete this expense</h2>
        <p className="mb-3 text-sm text-neutral-500">
          Deleting removes it from expense lists and search and stops it counting toward everyone&rsquo;s
          balances.{expense.receiptId ? " Its receipt file is removed for good." : ""} The payer or the person
          who deletes it can restore it later from Activity{expense.receiptId ? ", but the receipt does not come back" : ""}.
        </p>
        <DeleteExpenseButton expenseId={expense.id} description={expense.description} amountInCents={expense.amountInCents} currency={expense.currency} paidByMe={expense.paidById === me.id} hasReceipt={expense.receipts.length > 0 || !!expense.receiptId} variant="card" />
      </Card>
      )}
    </div>
  );
}
