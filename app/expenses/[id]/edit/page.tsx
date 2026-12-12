import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getMyExpense } from "@/lib/data";
import { editExpenseForm, restoreExpenseForm } from "@/app/actions";
import { Button, Card, Input, Label, selectClass } from "@/components/ui/ui";
import { CategorySelect } from "@/components/CategorySelect";
import { flashText } from "@/lib/flash";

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

  const backHref = expense.groupId ? `/groups/${expense.groupId}` : "/dashboard";

  if (expense.voidedAt) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Link href={backHref} className="text-sm text-brand-dark hover:underline">← Back</Link>
        <Card className="p-6">
          <h1 className="text-lg font-bold text-ink">This expense is voided</h1>
          <p className="mt-1 text-sm text-neutral-600">
            &ldquo;{expense.description}&rdquo; was voided and no longer counts toward balances, so it can&apos;t be
            edited. {expense.paidById === me.id ? "You can restore it — the receipt file does not come back, but the expense counts again." : "Only the payer can restore it."}
          </p>
          {expense.paidById === me.id && (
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
    prisma.expenseSplit.findMany({ where: { expenseId: id }, include: { user: { select: { id: true, name: true } } } }),
    prisma.expenseItem.count({ where: { expenseId: id } }),
  ]);
  const hasItems = itemCount > 0;
  const splitByUser = new Map(splits.map((s) => [s.userId, s.amountOwedInCents]));
  const partyIds = new Set<string>([expense.paidById, ...splits.map((s) => s.userId)]);

  // People who may appear on this expense: existing parties always; plus
  // current group members (group) or my accepted/pending friends (friend expense).
  const people = new Map<string, { id: string; name: string }>();
  for (const s of splits) people.set(s.user.id, { id: s.user.id, name: s.user.name });
  if (!people.has(expense.paidById)) {
    const payer = await prisma.user.findUnique({ where: { id: expense.paidById }, select: { id: true, name: true } });
    if (payer) people.set(payer.id, payer);
  }
  if (expense.groupId) {
    const members = await prisma.groupMember.findMany({
      where: { groupId: expense.groupId, status: "MEMBER" },
      include: { user: { select: { id: true, name: true } } },
    });
    for (const m of members) people.set(m.user.id, { id: m.user.id, name: m.user.name });
  } else {
    const rows = await prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
      include: {
        userA: { select: { id: true, name: true } },
        userB: { select: { id: true, name: true } },
      },
    });
    for (const r of rows) {
      const other = r.userAId === me.id ? r.userB : r.userA;
      people.set(other.id, { id: other.id, name: other.name });
    }
  }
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
      {hasItems && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          This expense has receipt items, so its amount and splits come from the itemization and can&apos;t be
          changed here. You can edit the description, category, date, and notes — or manage amounts on the{" "}
          <Link href={`/receipts/${expense.id}`} className="font-medium underline">receipt page</Link>.
        </div>
      )}
      <Card>
        <form action={editExpenseForm} className="space-y-3">
          <input type="hidden" name="expenseId" value={expense.id} />
          <div><Label>Description</Label><Input name="description" required maxLength={200} defaultValue={expense.description} /></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div><Label>Amount</Label><Input name="amount" type="number" step="0.01" min="0.01" required defaultValue={(expense.amountInCents / 100).toFixed(2)} disabled={hasItems} /></div>
            <div><Label>Currency</Label><Input name="currency" defaultValue={expense.currency} maxLength={3} disabled={hasItems} /></div>
            <div className="col-span-2 sm:col-span-1"><Label>Category</Label><CategorySelect defaultValue={expense.category} /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Date</Label><Input name="date" type="date" defaultValue={expense.date.toISOString().slice(0, 10)} /></div>
            <div><Label>Notes</Label><Input name="notes" defaultValue={expense.notes ?? ""} /></div>
          </div>
          <div>
            <Label>Paid by</Label>
            <select name="paidById" className={`${selectClass} w-full`} defaultValue={expense.paidById} disabled={hasItems}>
              {peopleList.map((p) => (
                <option key={p.id} value={p.id}>{p.id === me.id ? "You" : p.name}</option>
              ))}
            </select>
          </div>
          {!hasItems && (
            <>
              <div>
                <Label>Split mode</Label>
                <select name="mode" className={`${selectClass} w-full`} defaultValue={defaultMode}>
                  <option value="equal">Equal</option>
                  <option value="exact">Exact amounts</option>
                  <option value="percentage">Percentages</option>
                  <option value="shares">Shares (weights)</option>
                </select>
              </div>
              <div className="space-y-1 text-sm">
                {peopleList.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2">
                    <label className="flex min-h-11 min-w-0 flex-1 basis-36 cursor-pointer items-center gap-2">
                      <input type="checkbox" name="participantIds" value={p.id} defaultChecked={partyIds.has(p.id)} className="h-4 w-4 shrink-0 accent-[#1cc29f]" />
                      <span className="truncate">{p.id === me.id ? "You" : p.name}</span>
                    </label>
                    <Input name={`pct_${p.id}`} type="number" placeholder="% (percentage mode)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" />
                    <Input name={`exact_${p.id}`} type="number" step="0.01" placeholder="$ (exact mode)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" defaultValue={splitByUser.has(p.id) ? (splitByUser.get(p.id)! / 100).toFixed(2) : ""} />
                    <Input name={`share_${p.id}`} type="number" min="1" max="1000" placeholder="Shares (default 1)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" />
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="flex gap-2 pt-1">
            <Button type="submit">Save changes</Button>
            <Link href={backHref}><Button type="button" variant="secondary">Cancel</Button></Link>
          </div>
        </form>
      </Card>
    </div>
  );
}
