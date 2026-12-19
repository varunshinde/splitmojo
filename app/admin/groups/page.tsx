import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card, Input, Button, BalanceText } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

export default async function AdminGroupsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string; notice?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  const where = q ? { name: { contains: q, mode: "insensitive" as const } } : {};

  const [total, groups] = await Promise.all([
    prisma.group.count({ where }),
    prisma.group.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { _count: { select: { members: true, expenses: true, settlements: true } } },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}
      <form method="get" className="flex items-end gap-2">
        <div className="min-w-56 flex-1">
          <Input name="q" defaultValue={q} placeholder="Search groups by name…" aria-label="Search groups" />
        </div>
        <Button type="submit" variant="secondary">Search</Button>
      </form>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className="px-4 py-3 font-medium">Group</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 font-medium">Created</th>
              <th className="px-4 py-3 text-right font-medium">Members</th>
              <th className="px-4 py-3 text-right font-medium">Expenses</th>
              <th className="px-4 py-3 text-right font-medium">Settlements</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {groups.map((g) => (
              <tr key={g.id} className="hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <Link href={`/admin/groups/${g.id}`} className="font-medium text-brand-dark hover:underline">{g.name}</Link>
                  <div className="text-xs text-neutral-500">base currency {g.baseCurrency}</div>
                </td>
                <td className="px-4 py-3 text-neutral-600">{g.type}</td>
                <td className="px-4 py-3 text-neutral-600">{g.createdAt.toISOString().slice(0, 10)} UTC</td>
                <td className="px-4 py-3 text-right text-neutral-600">{g._count.members}</td>
                <td className="px-4 py-3 text-right text-neutral-600">{g._count.expenses}</td>
                <td className="px-4 py-3 text-right text-neutral-600">{g._count.settlements}</td>
              </tr>
            ))}
            {groups.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-neutral-500">No groups match.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="flex items-center justify-between text-sm text-neutral-500">
        <span>{total} group{total === 1 ? "" : "s"} · page {page} of {pages}</span>
        <span className="flex gap-2">
          {page > 1 && <Link className="text-brand-dark hover:underline" href={`/admin/groups?q=${encodeURIComponent(q)}&page=${page - 1}`}>← Newer</Link>}
          {page < pages && <Link className="text-brand-dark hover:underline" href={`/admin/groups?q=${encodeURIComponent(q)}&page=${page + 1}`}>Older →</Link>}
        </span>
      </div>
    </div>
  );
}
