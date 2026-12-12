import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import { Button, Card, Input, Label } from "@/components/ui/ui";
export const dynamic = "force-dynamic";

// Search is scoped to expenses the session user participates in — never the
// whole database.
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string; min?: string; max?: string; from?: string; participant?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const expenses = await prisma.expense.findMany({
    where: {
      AND: [
        { OR: [{ paidById: me.id }, { splits: { some: { userId: me.id } } }] },
        ...(sp.q ? [{ description: { contains: sp.q, mode: "insensitive" as const } }] : []),
        ...(sp.min || sp.max ? [{ amountInCents: { ...(sp.min ? { gte: Math.round(parseFloat(sp.min) * 100) } : {}), ...(sp.max ? { lte: Math.round(parseFloat(sp.max) * 100) } : {}) } }] : []),
        ...(sp.from ? [{ date: { gte: new Date(sp.from) } }] : []),
        ...(sp.participant ? [{ splits: { some: { user: { name: { contains: sp.participant, mode: "insensitive" as const } } } } }] : []),
      ],
    },
    include: { paidBy: true, group: true, splits: { include: { user: true } } },
    orderBy: { date: "desc" }, take: 200,
  }).catch(() => []);
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <h1 className="text-2xl font-bold">Search</h1>
      <Card>
        <form className="grid gap-3 md:grid-cols-5">
          <div className="md:col-span-2"><Label htmlFor="search-q">Description</Label><Input id="search-q" name="q" defaultValue={sp.q ?? ""} /></div>
          <div className="grid grid-cols-2 gap-3 md:contents">
            <div><Label htmlFor="search-min">Min amount</Label><Input id="search-min" name="min" type="number" inputMode="decimal" step="0.01" defaultValue={sp.min ?? ""} className="text-right tabular-nums" /></div>
            <div><Label htmlFor="search-max">Max amount</Label><Input id="search-max" name="max" type="number" inputMode="decimal" step="0.01" defaultValue={sp.max ?? ""} className="text-right tabular-nums" /></div>
          </div>
          <div><Label htmlFor="search-from">From date</Label><Input id="search-from" name="from" type="date" defaultValue={sp.from ?? ""} /></div>
          <div><Label htmlFor="search-participant">Participant</Label><Input id="search-participant" name="participant" defaultValue={sp.participant ?? ""} /></div>
          <div className="md:col-span-5">
            <Button type="submit" className="min-h-12 w-full sm:w-auto md:min-h-11">Search</Button>
          </div>
        </form>
      </Card>
      <section aria-label="Search results">
        {expenses.length === 0 ? (
          <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">
            No matching expenses. <Link href="/expenses/new" className="font-semibold text-brand hover:underline">Add an expense</Link>
          </p>
        ) : (
          <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-4">
            {expenses.map((e) => (
              <article key={e.id} className="flex min-h-[52px] items-center gap-3 py-3 md:min-h-12">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-medium">{e.description}</h2>
                  <p className="truncate text-[13px] text-neutral-500">
                    {e.group ? e.group.name : "Friend expense"} · {e.date.toISOString().slice(0, 10)} · paid by {e.paidById === me.id ? "you" : e.paidBy.name}
                  </p>
                  <p className="truncate text-[13px] text-neutral-400">
                    Split with {e.splits.map((split) => (split.userId === me.id ? "you" : split.user.name)).join(", ")}
                  </p>
                </div>
                <span className="shrink-0 text-base font-semibold tabular-nums">{formatMoney(e.amountInCents, e.currency)}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
