import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getMyExpense } from "@/lib/data";
import { restoreExpenseForm } from "@/app/actions";
import { Button, Card } from "@/components/ui/ui";
import { EditExpenseForm } from "@/components/EditExpenseForm";
import { DeleteExpenseButton } from "@/components/DeleteExpenseButton";
import { flashText } from "@/lib/flash";
import { settlementsExistFor } from "@/lib/composition-server";

export const dynamic = "force-dynamic";

/**
 * The expense edit page — one path for group and friend expenses.
 * Itemized expenses (with receipt items) edit metadata only; their amounts
 * and splits are owned by the itemization on the receipt page.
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

  const [splits, itemCount] = await Promise.all([
    prisma.expenseSplit.findMany({ where: { expenseId: id }, include: { user: { select: { id: true, name: true, email: true } } } }),
    prisma.expenseItem.count({ where: { expenseId: id } }),
  ]);
  const hasItems = itemCount > 0;
  const splitByUser = new Map(splits.map((s) => [s.userId, s.amountOwedInCents]));

  // People who may appear on this expense: existing parties always; plus
  // current group members (group) or my accepted/pending friends (friend expense).
  const people = new Map<string, { id: string; name: string; email?: string }>();
  for (const s of splits) people.set(s.user.id, { id: s.user.id, name: s.user.name, email: s.user.email });
  if (!people.has(expense.paidById)) {
    const payer = await prisma.user.findUnique({ where: { id: expense.paidById }, select: { id: true, name: true, email: true } });
    if (payer) people.set(payer.id, payer);
  }
  if (expense.groupId) {
    const members = await prisma.groupMember.findMany({
      where: { groupId: expense.groupId, status: "MEMBER" },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    for (const m of members) people.set(m.user.id, { id: m.user.id, name: m.user.name, email: m.user.email });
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
      people.set(other.id, { id: other.id, name: other.name, email: other.email });
    }
  }
  if (!people.has(me.id)) people.set(me.id, { id: me.id, name: me.name, email: me.email });
  const peopleList = [...people.values()].sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name)));

  const amounts = splits.map((s) => s.amountOwedInCents);
  const looksEqual = amounts.length > 0 && Math.max(...amounts) - Math.min(...amounts) <= 1;
  const defaultMode = looksEqual ? "equal" : "exact";
  const errorText = sp.error ? flashText(sp.error, "error") : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href={backHref} className="text-sm text-brand-dark hover:underline">← Back</Link>
      <h1 className="text-xl font-bold text-ink">Edit expense</h1>
      {errorText && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{errorText}</div>}
      <p className="text-sm text-neutral-500">
        Items, tax, tip, fees, split mode and total all edit here. Receipt photos live on the{" "}
        <Link href={`/receipts/${expense.id}`} className="font-medium text-brand hover:underline">receipt page</Link>.
      </p>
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
      <Card className="p-6">
        <h2 className="mb-1 font-semibold">Delete this expense</h2>
        <p className="mb-3 text-sm text-neutral-500">
          Deleting removes it from expense lists and search and stops it counting toward everyone&rsquo;s
          balances.{expense.receiptId ? " Its receipt file is removed for good." : ""} The payer or the person
          who deletes it can restore it later from Activity{expense.receiptId ? ", but the receipt does not come back" : ""}.
        </p>
        <DeleteExpenseButton expenseId={expense.id} description={expense.description} amountInCents={expense.amountInCents} currency={expense.currency} paidByMe={expense.paidById === me.id} hasReceipt={expense.receipts.length > 0 || !!expense.receiptId} variant="card" />
      </Card>
    </div>
  );
}
