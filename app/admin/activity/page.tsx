import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

function dt(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** Platform-wide activity feed: the same Activity rows users see in their
 *  own feeds, across every group and friendship, newest first. */
export default async function AdminActivityPage() {
  await requireAdmin();
  const rows = await prisma.activity.findMany({
    orderBy: { createdAt: "desc" },
    take: 75,
    include: {
      user: { select: { id: true, name: true } },
      subject: { select: { id: true, name: true } },
      group: { select: { id: true, name: true } },
    },
  });

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-sm font-semibold text-ink">Latest platform activity</h2>
      <p className="mb-3 text-xs text-neutral-500">The 75 most recent events across all users and groups.</p>
      <ul className="divide-y divide-neutral-100 text-sm">
        {rows.map((a) => (
          <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <div className="text-neutral-700">{a.message}</div>
              <div className="mt-0.5 text-xs text-neutral-500">
                {a.user && (
                  <>by <Link href={`/admin/users/${a.user.id}`} className="text-brand-dark hover:underline">{a.user.name}</Link></>
                )}
                {a.group && (
                  <> · in <Link href={`/admin/groups/${a.group.id}`} className="text-brand-dark hover:underline">{a.group.name}</Link></>
                )}
                {" "}· {a.type}
              </div>
            </div>
            <span className="shrink-0 text-xs text-neutral-500">{dt(a.createdAt)}</span>
          </li>
        ))}
        {rows.length === 0 && <li className="py-2 text-neutral-500">No activity yet.</li>}
      </ul>
    </Card>
  );
}
