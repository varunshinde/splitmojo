import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

function dt(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** The admin audit trail: every mutating action taken in this panel,
 *  newest first. Rows survive deletion of the accounts involved. */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const actionFilter = (sp.action ?? "").trim();
  const where = actionFilter ? { action: { startsWith: actionFilter } } : {};

  const rows = await prisma.adminAuditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const adminIds = [...new Set(rows.map((r) => r.adminId))];
  const admins = adminIds.length
    ? await prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true, email: true } })
    : [];
  const byId = new Map(admins.map((a) => [a.id, a]));

  return (
    <div className="space-y-4">
      <form method="get" className="flex items-end gap-2">
        <input
          name="action"
          defaultValue={actionFilter}
          placeholder="Filter by action prefix, e.g. user. or group."
          className="min-w-56 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
          aria-label="Filter by action"
        />
        <button type="submit" className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-neutral-50">
          Filter
        </button>
      </form>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Admin</th>
              <th className="px-4 py-3 font-medium">Action</th>
              <th className="px-4 py-3 font-medium">Target</th>
              <th className="px-4 py-3 font-medium">Details</th>
              <th className="px-4 py-3 font-medium">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {rows.map((r) => {
              const a = byId.get(r.adminId);
              return (
                <tr key={r.id} className="align-top hover:bg-neutral-50">
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-500">{dt(r.createdAt)}</td>
                  <td className="px-4 py-3">
                    {a ? (
                      <Link href={`/admin/users/${a.id}`} className="text-brand-dark hover:underline">{a.name}</Link>
                    ) : (
                      <span className="font-mono text-xs text-neutral-500">{r.adminId.slice(0, 10)}…</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{r.action}</td>
                  <td className="px-4 py-3 text-xs text-neutral-600">
                    {r.targetType}
                    {r.targetId && (r.targetType === "user" || r.targetType === "group") ? (
                      <> · <Link href={`/admin/${r.targetType}s/${r.targetId}`} className="text-brand-dark hover:underline">{r.targetId.slice(0, 10)}…</Link></>
                    ) : r.targetId ? (
                      <> · {r.targetId}</>
                    ) : null}
                  </td>
                  <td className="max-w-72 px-4 py-3">
                    {r.details ? (
                      <code className="block truncate text-xs text-neutral-600" title={JSON.stringify(r.details)}>
                        {JSON.stringify(r.details)}
                      </code>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-neutral-500">{r.ip ?? "—"}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-neutral-500">No audit entries yet — admin actions will appear here.</td></tr>
            )}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-neutral-500">Showing the 100 most recent entries. The trail is append-only and survives account deletions.</p>
    </div>
  );
}
