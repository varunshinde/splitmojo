import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { isEligibleDemoTarget } from "@/lib/demo-data";
import { AdminDemoForm } from "@/components/AdminDemoForm";
import { removeDemoAction } from "./actions";
import { Button, Card, Input } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

/**
 * /admin/demo — generate labeled, removable demo data for one real
 * user, and remove earlier batches. Removal deletes manifest rows
 * only; see lib/demo-data.ts for the safety rules.
 */
export default async function AdminDemoPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; notice?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();

  const candidates = q
    ? await prisma.user.findMany({
        where: { email: { contains: q, mode: "insensitive" } },
        orderBy: { createdAt: "desc" },
        take: 40,
        select: { id: true, name: true, email: true, isPlaceholder: true, passwordHash: true },
      })
    : [];
  const targets = candidates.filter(isEligibleDemoTarget).slice(0, 20)
    .map(({ id, name, email }) => ({ id, name, email }));

  const batches = await prisma.demoBatch.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { _count: { select: { rows: true } } },
  });
  const targetUsers = await prisma.user.findMany({
    where: { id: { in: [...new Set(batches.map((b) => b.targetUserId))] } },
    select: { id: true, name: true, email: true },
  });
  const targetById = new Map(targetUsers.map((u) => [u.id, u]));

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}
      <Card className="p-4 sm:p-5">
        <h2 className="text-lg font-semibold text-ink">Generate demo data</h2>
        <p className="mb-4 mt-1 text-sm text-neutral-500">
          Adds a labeled demo set around one real account so every screen has realistic content.
          Each batch is recorded row by row and can be removed exactly, without touching real data.
        </p>
        <AdminDemoForm targets={targets} query={q} />
      </Card>

      <Card className="p-4 sm:p-5">
        <h2 className="text-lg font-semibold text-ink">Demo batches</h2>
        {batches.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">No demo batches yet.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {batches.map((batch) => {
              const target = targetById.get(batch.targetUserId);
              const kinds = Array.isArray(batch.kinds) ? (batch.kinds as string[]).join(", ") : "";
              return (
                <div key={batch.id} className="rounded-xl border border-neutral-200 px-4 py-3">
                  <p className="text-sm">
                    <span className="font-medium text-ink">{target?.name ?? "Unknown user"}</span>{" "}
                    <span className="break-all text-neutral-500">{target?.email ?? batch.targetUserId}</span>
                  </p>
                  <p className="mt-1 text-sm text-neutral-600">
                    {kinds} · {batch._count.rows} manifest rows · created{" "}
                    {batch.createdAt.toISOString().slice(0, 10)}
                    {batch.removedAt
                      ? ` · removed ${batch.removedAt.toISOString().slice(0, 10)}`
                      : " · active"}
                  </p>
                  {!batch.removedAt && target && (
                    <form action={removeDemoAction} className="mt-3 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="batchId" value={batch.id} />
                      <label className="min-w-56 flex-1 text-sm font-medium text-ink">
                        Type <span className="break-all">{target.email}</span> to remove this batch
                        <Input name="confirmEmail" autoComplete="off" placeholder="target email" className="mt-1" required />
                      </label>
                      <Button type="submit" variant="danger">Remove batch</Button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
