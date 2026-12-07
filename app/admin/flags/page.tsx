import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card, Button, Input } from "@/components/ui/ui";
import { createFlagAction, deleteFlagAction, flagAddUserAction, flagRemoveUserAction } from "../actions";

export const dynamic = "force-dynamic";

function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Feature flags: per-user rollout lists, matching the app's FeatureFlag
 *  model (a flag key + the user ids it is enabled for). */
export default async function AdminFlagsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const flags = await prisma.featureFlag.findMany({ orderBy: { key: "asc" } });
  const allIds = [...new Set(flags.flatMap((f) => idsOf(f.enabledForUserIds)))];
  const users = allIds.length
    ? await prisma.user.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, email: true } })
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}

      <Card className="p-4">
        <h2 className="text-sm font-semibold text-ink">New flag</h2>
        <form action={createFlagAction} className="mt-2 flex flex-wrap gap-2">
          <Input name="key" placeholder="e.g. new-dashboard" className="min-w-56 flex-1" aria-label="New flag key" />
          <Button type="submit" variant="secondary">Create flag</Button>
        </form>
        <p className="mt-2 text-xs text-neutral-500">
          Flags in this app are per-user rollouts: a flag does nothing until code checks it for a user,
          and it applies only to the users listed under it.
        </p>
      </Card>

      {flags.map((flag) => {
        const ids = idsOf(flag.enabledForUserIds);
        return (
          <Card key={flag.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-sm font-semibold text-ink">{flag.key}</h3>
              <form action={deleteFlagAction}>
                <input type="hidden" name="key" value={flag.key} />
                <Button type="submit" variant="danger" className="px-2.5 py-1 text-xs">Delete flag</Button>
              </form>
            </div>
            <div className="mt-2 text-sm text-neutral-600">
              Enabled for {ids.length} user{ids.length === 1 ? "" : "s"}:
            </div>
            <ul className="mt-2 flex flex-wrap gap-2">
              {ids.map((id) => {
                const u = byId.get(id);
                return (
                  <li key={id} className="flex items-center gap-2 rounded-full bg-neutral-100 py-1 pl-3 pr-1.5 text-xs">
                    {u ? (
                      <Link href={`/admin/users/${id}`} className="text-brand-dark hover:underline">{u.name} · {u.email}</Link>
                    ) : (
                      <span className="font-mono">{id} (deleted)</span>
                    )}
                    <form action={flagRemoveUserAction}>
                      <input type="hidden" name="key" value={flag.key} />
                      <input type="hidden" name="userId" value={id} />
                      <button type="submit" className="rounded-full bg-white px-2 py-0.5 font-medium text-red-600 ring-1 ring-neutral-200 hover:bg-red-50" aria-label={`Remove from ${flag.key}`}>
                        Remove
                      </button>
                    </form>
                  </li>
                );
              })}
              {ids.length === 0 && <li className="text-sm text-neutral-400">Nobody yet.</li>}
            </ul>
            <form action={flagAddUserAction} className="mt-3 flex flex-wrap gap-2">
              <input type="hidden" name="key" value={flag.key} />
              <Input name="email" placeholder="user@example.com" className="min-w-52 flex-1" aria-label={`Add a user to ${flag.key} by email`} />
              <Button type="submit" variant="secondary">Add user</Button>
            </form>
          </Card>
        );
      })}
      {flags.length === 0 && (
        <p className="text-sm text-neutral-500">No feature flags yet — create the first one above.</p>
      )}
    </div>
  );
}
