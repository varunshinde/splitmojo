import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card, Button, Input, BalanceText } from "@/components/ui/ui";
import { deleteGroupAction, removeGroupMemberAction } from "../../actions";

export const dynamic = "force-dynamic";

function dt(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export default async function AdminGroupDetailPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;

  const group = await prisma.group.findUnique({ where: { id } }).catch(() => null);
  if (!group) notFound();

  const [members, expenses, expenseAgg, settlementCount] = await Promise.all([
    prisma.groupMember.findMany({
      where: { groupId: id },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.expense.findMany({
      where: { groupId: id },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { paidBy: { select: { name: true } } },
    }),
    prisma.expense.aggregate({ where: { groupId: id, voidedAt: null }, _sum: { amountInCents: true }, _count: { _all: true } }),
    prisma.settlement.count({ where: { groupId: id } }),
  ]);

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}

      <div>
        <Link href="/admin/groups" className="text-sm text-brand-dark hover:underline">← All groups</Link>
        <h2 className="mt-1 text-xl font-bold text-ink">{group.name}</h2>
        <div className="text-sm text-neutral-500">
          {group.type} · base currency {group.baseCurrency} · created {dt(group.createdAt)} · {members.length} members ·{" "}
          {expenseAgg._count._all} expenses (<BalanceText cents={expenseAgg._sum.amountInCents ?? 0} currency={group.baseCurrency} /> total) · {settlementCount} settlements
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Members</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {members.map((m) => (
              <li key={m.userId} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link href={`/admin/users/${m.user.id}`} className="font-medium text-brand-dark hover:underline">{m.user.name}</Link>
                  <div className="truncate text-xs text-neutral-500">{m.user.email}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-neutral-500">{m.status} · {m.joinedAt.toISOString().slice(0, 10)} UTC</span>
                  <form action={removeGroupMemberAction}>
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="userId" value={m.userId} />
                    <Button type="submit" variant="danger" className="px-2.5 py-1 text-xs">Remove</Button>
                  </form>
                </div>
              </li>
            ))}
            {members.length === 0 && <li className="py-2 text-neutral-500">No members.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Recent expenses</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {expenses.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <span className={e.voidedAt ? "text-neutral-400 line-through" : "text-neutral-700"}>{e.description}</span>
                  <div className="text-xs text-neutral-500">paid by {e.paidBy.name} · {e.date.toISOString().slice(0, 10)}{e.voidedAt ? " · voided" : ""}</div>
                </div>
                <BalanceText cents={e.amountInCents} currency={e.currency} className="shrink-0 font-medium" />
              </li>
            ))}
            {expenses.length === 0 && <li className="py-2 text-neutral-500">No expenses.</li>}
          </ul>
        </Card>
      </div>

      <Card className="border-red-200 p-4">
        <h3 className="text-sm font-semibold text-red-700">Danger zone — delete group</h3>
        <p className="mt-1 text-xs text-neutral-500">
          Permanently deletes the group with all its expenses, settlements, and activity. This cannot be undone.
          Type the group&apos;s exact name to confirm.
        </p>
        <form action={deleteGroupAction} className="mt-2 flex flex-wrap gap-2">
          <input type="hidden" name="groupId" value={group.id} />
          <Input name="confirmName" placeholder={group.name} className="min-w-56 flex-1" aria-label="Type the group name to confirm deletion" />
          <Button type="submit" variant="danger">Delete group</Button>
        </form>
      </Card>
    </div>
  );
}
