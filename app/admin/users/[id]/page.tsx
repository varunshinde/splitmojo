import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card, Button, Input, BalanceText } from "@/components/ui/ui";
import { UserBadges } from "../page";
import {
  setProAction, setSuspendedAction, setAdminAction, verifyEmailAction,
  revokeSessionsAction, revokeDevicesAction, sendResetAction,
  resendVerificationAction, deleteUserAction,
} from "../../actions";

export const dynamic = "force-dynamic";

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function dt(d: Date | null | undefined): string {
  return d ? d.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—";
}

function ActionForm({
  action, userId, fields, children,
}: {
  action: (formData: FormData) => Promise<void>;
  userId: string;
  fields?: Record<string, string>;
  children: React.ReactNode;
}) {
  return (
    <form action={action} className="inline">
      <input type="hidden" name="userId" value={userId} />
      {fields && Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
    </form>
  );
}

export default async function AdminUserDetailPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const admin = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;

  const user = await prisma.user.findUnique({ where: { id } }).catch(() => null);
  if (!user) notFound();
  const isSelf = user.id === admin.id;

  const [
    memberships, expenseAgg, expenseCount, settlementsSent, settlementsReceived,
    friendsA, friendsB, sessions, devices, attempts, activities, receiptCount,
  ] = await Promise.all([
    prisma.groupMember.findMany({
      where: { userId: id },
      include: { group: { select: { id: true, name: true } } },
      orderBy: { joinedAt: "desc" },
    }),
    prisma.expense.aggregate({ where: { paidById: id, voidedAt: null }, _sum: { amountInCents: true } }),
    prisma.expense.count({ where: { paidById: id, voidedAt: null } }),
    prisma.settlement.count({ where: { fromUserId: id } }),
    prisma.settlement.count({ where: { toUserId: id } }),
    prisma.friendship.count({ where: { userAId: id, status: "ACCEPTED" } }),
    prisma.friendship.count({ where: { userBId: id, status: "ACCEPTED" } }),
    prisma.session.findMany({ where: { userId: id }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.trustedDevice.findMany({ where: { userId: id }, orderBy: { lastSeenAt: "desc" } }),
    prisma.loginAttempt.findMany({ where: { email: user.email }, orderBy: { createdAt: "desc" }, take: 12 }),
    prisma.activity.findMany({ where: { userId: id }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.receipt.count({ where: { expense: { paidById: id } } }),
  ]);

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/users" className="text-sm text-brand-dark hover:underline">← All users</Link>
          <h2 className="mt-1 text-xl font-bold text-ink">{user.name} {isSelf && <span className="text-sm font-medium text-neutral-500">(you)</span>}</h2>
          <div className="text-sm text-neutral-500">{user.email}</div>
          <div className="mt-2"><UserBadges u={user} /></div>
        </div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          <div><div className="text-xs text-neutral-500">Groups</div><div className="font-semibold">{memberships.length}</div></div>
          <div><div className="text-xs text-neutral-500">Expenses paid</div><div className="font-semibold">{expenseCount}</div></div>
          <div><div className="text-xs text-neutral-500">Friends</div><div className="font-semibold">{friendsA + friendsB}</div></div>
          <div><div className="text-xs text-neutral-500">Settlements</div><div className="font-semibold">{settlementsSent + settlementsReceived}</div></div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-2 p-4 text-sm">
          <h3 className="font-semibold text-ink">Account</h3>
          <dl className="grid grid-cols-[130px_1fr] gap-y-1.5">
            <dt className="text-neutral-500">User ID</dt><dd className="font-mono text-xs">{user.id}</dd>
            <dt className="text-neutral-500">Joined</dt><dd>{dt(user.createdAt)}</dd>
            <dt className="text-neutral-500">Email verified</dt><dd>{user.emailVerifiedAt ? dt(user.emailVerifiedAt) : "No"}</dd>
            <dt className="text-neutral-500">Has password</dt><dd>{user.passwordHash ? "Yes" : "No (placeholder until claimed)"}</dd>
            <dt className="text-neutral-500">Default currency</dt><dd>{user.defaultCurrency}</dd>
            <dt className="text-neutral-500">Paid volume</dt>
            <dd><BalanceText cents={expenseAgg._sum.amountInCents ?? 0} currency={user.defaultCurrency} /> across {expenseCount} expenses</dd>
            <dt className="text-neutral-500">Receipts</dt>
            <dd>{receiptCount} attached · {fmtBytes(Number(user.receiptStorageUsedBytes))} of {fmtBytes(Number(user.receiptStorageQuotaBytes))} quota</dd>
          </dl>
        </Card>

        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold text-ink">Controls</h3>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={setProAction} userId={user.id} fields={{ enabled: user.isPro ? "0" : "1" }}>
              <Button type="submit" variant="secondary">{user.isPro ? "Remove Pro" : "Grant Pro"}</Button>
            </ActionForm>
            {!user.emailVerifiedAt && !user.isPlaceholder && (
              <ActionForm action={verifyEmailAction} userId={user.id}>
                <Button type="submit" variant="secondary">Mark email verified</Button>
              </ActionForm>
            )}
            {!user.emailVerifiedAt && !user.isPlaceholder && (
              <ActionForm action={resendVerificationAction} userId={user.id}>
                <Button type="submit" variant="secondary">Resend verification email</Button>
              </ActionForm>
            )}
            {user.passwordHash && !user.isPlaceholder && (
              <ActionForm action={sendResetAction} userId={user.id}>
                <Button type="submit" variant="secondary">Send password reset</Button>
              </ActionForm>
            )}
            <ActionForm action={revokeSessionsAction} userId={user.id}>
              <Button type="submit" variant="secondary">Sign out everywhere</Button>
            </ActionForm>
            <ActionForm action={revokeDevicesAction} userId={user.id}>
              <Button type="submit" variant="secondary">Remove trusted devices</Button>
            </ActionForm>
            {!isSelf && (
              <>
                <ActionForm action={setSuspendedAction} userId={user.id} fields={{ suspended: user.isSuspended ? "0" : "1" }}>
                  <Button type="submit" variant={user.isSuspended ? "secondary" : "danger"}>
                    {user.isSuspended ? "Lift suspension" : "Suspend account"}
                  </Button>
                </ActionForm>
                <ActionForm action={setAdminAction} userId={user.id} fields={{ isAdmin: user.isAdmin ? "0" : "1" }}>
                  <Button type="submit" variant="secondary">{user.isAdmin ? "Remove admin" : "Make admin"}</Button>
                </ActionForm>
              </>
            )}
          </div>
          {isSelf && <p className="text-xs text-neutral-500">Suspend, admin-flag, and delete are disabled for your own account so you can&apos;t lock yourself out.</p>}

          {!isSelf && (
            <div className="border-t border-red-100 pt-3">
              <h4 className="text-sm font-semibold text-red-700">Danger zone — delete account</h4>
              <p className="mt-1 text-xs text-neutral-500">
                Tombstones the account like self-service deletion: identity, credentials, sessions, and devices are wiped;
                shared expenses stay as &ldquo;Deleted user&rdquo;. Type the account&apos;s email to confirm.
              </p>
              <form action={deleteUserAction} className="mt-2 flex flex-wrap gap-2">
                <input type="hidden" name="userId" value={user.id} />
                <Input name="confirmEmail" placeholder={user.email} className="min-w-56 flex-1" aria-label="Type the account email to confirm deletion" />
                <Button type="submit" variant="danger">Delete account</Button>
              </form>
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Groups ({memberships.length})</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {memberships.map((m) => (
              <li key={m.groupId} className="flex items-center justify-between py-2">
                <Link href={`/admin/groups/${m.group.id}`} className="text-brand-dark hover:underline">{m.group.name}</Link>
                <span className="text-xs text-neutral-500">{m.status} · joined {m.joinedAt.toISOString().slice(0, 10)} UTC</span>
              </li>
            ))}
            {memberships.length === 0 && <li className="py-2 text-neutral-500">No groups.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Trusted devices ({devices.length})</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {devices.map((d) => (
              <li key={d.id} className="py-2">
                <div className="truncate text-neutral-700">{d.userAgent}</div>
                <div className="text-xs text-neutral-500">
                  {[d.city, d.region, d.country].filter((p) => p && p !== "Unknown").join(", ") || "Unknown location"} · {d.ipAddress} · last seen {dt(d.lastSeenAt)} · trust expires {dt(d.expiresAt)}
                </div>
              </li>
            ))}
            {devices.length === 0 && <li className="py-2 text-neutral-500">No trusted devices.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Sessions ({sessions.length} most recent)</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2">
                <span className="font-mono text-xs text-neutral-600">{s.id.slice(0, 12)}…</span>
                <span className="text-xs text-neutral-500">
                  created {dt(s.createdAt)} · last seen {dt(s.lastSeenAt)} · {s.expiresAt > new Date() ? `expires ${dt(s.expiresAt)}` : "expired"}
                </span>
              </li>
            ))}
            {sessions.length === 0 && <li className="py-2 text-neutral-500">No sessions.</li>}
          </ul>
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Recent sign-in attempts</h3>
          <ul className="divide-y divide-neutral-100 text-sm">
            {attempts.map((a) => (
              <li key={a.id} className="flex items-center justify-between py-2">
                <span className="text-neutral-700">{a.kind}</span>
                <span className="text-xs text-neutral-500">
                  {a.ip} · {dt(a.createdAt)} · {a.succeeded ? <span className="text-emerald-600">succeeded</span> : <span className="text-red-700">failed</span>}
                </span>
              </li>
            ))}
            {attempts.length === 0 && <li className="py-2 text-neutral-500">No attempts recorded.</li>}
          </ul>
        </Card>
      </div>

      <Card className="p-4">
        <h3 className="mb-2 text-sm font-semibold text-ink">Recent activity</h3>
        <ul className="divide-y divide-neutral-100 text-sm">
          {activities.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 truncate text-neutral-700">{a.message}</span>
              <span className="shrink-0 text-xs text-neutral-500">{a.type} · {dt(a.createdAt)}</span>
            </li>
          ))}
          {activities.length === 0 && <li className="py-2 text-neutral-500">No activity yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
