import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/db";
import { Card, Input, Button } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

const FILTERS: Record<string, { label: string; where: Record<string, unknown> }> = {
  all: { label: "All users", where: {} },
  verified: { label: "Verified", where: { emailVerifiedAt: { not: null } } },
  unverified: { label: "Unverified", where: { emailVerifiedAt: null, isPlaceholder: false } },
  placeholders: { label: "Placeholders", where: { isPlaceholder: true } },
  admins: { label: "Admins", where: { isAdmin: true } },
  pro: { label: "Pro", where: { isPro: true } },
  suspended: { label: "Suspended", where: { isSuspended: true } },
};

export function UserBadges({ u }: { u: { isAdmin: boolean; isPro: boolean; isSuspended: boolean; isPlaceholder: boolean; emailVerifiedAt: Date | null } }) {
  return (
    <span className="flex flex-wrap gap-1">
      {u.isSuspended && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">Suspended</span>}
      {u.isAdmin && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">Admin</span>}
      {u.isPro && <span className="rounded-full bg-brand-light px-2 py-0.5 text-[11px] font-medium text-brand-dark">Pro</span>}
      {u.isPlaceholder ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700">Placeholder</span>
      ) : u.emailVerifiedAt ? (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">Verified</span>
      ) : (
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-500">Unverified</span>
      )}
    </span>
  );
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string; page?: string; notice?: string; country?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const filterKey = sp.filter && FILTERS[sp.filter] ? sp.filter : "all";
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  const country = (sp.country ?? "").trim().slice(0, 8);

  const countries = await prisma.user.groupBy({
    by: ["signupCountry"],
    where: { signupCountry: { notIn: ["", "Unknown"] } },
    _count: { _all: true },
    orderBy: { _count: { signupCountry: "desc" } },
    take: 50,
  });

  const where: Record<string, unknown> = { ...FILTERS[filterKey].where };
  if (country) where.signupCountry = country;
  if (q) {
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ];
  }

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { _count: { select: { memberships: true, paidExpenses: true, sessions: true } } },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (over: Record<string, string>) => {
    const p = new URLSearchParams({ q, filter: filterKey, page: String(page), country, ...over });
    return `/admin/users?${p.toString()}`;
  };

  return (
    <div className="space-y-4">
      {sp.notice && (
        <div className="rounded-xl border border-brand bg-brand-light px-4 py-3 text-sm text-brand-dark">{sp.notice}</div>
      )}

      <form method="get" className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Input name="q" defaultValue={q} placeholder="Search by name or email…" aria-label="Search users" />
        </div>
        <select name="filter" defaultValue={filterKey} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm" aria-label="Filter users">
          {Object.entries(FILTERS).map(([key, f]) => (
            <option key={key} value={key}>{f.label}</option>
          ))}
        </select>
        <select name="country" defaultValue={country} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm" aria-label="Filter by signup country">
          <option value="">All countries</option>
          {countries.map((c) => (
            <option key={c.signupCountry} value={c.signupCountry}>{c.signupCountry} ({c._count._all})</option>
          ))}
        </select>
        <Button type="submit" variant="secondary">Search</Button>
      </form>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className="px-4 py-3 font-medium">User</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Location</th>
              <th className="px-4 py-3 font-medium">Joined</th>
              <th className="px-4 py-3 text-right font-medium">Groups</th>
              <th className="px-4 py-3 text-right font-medium">Expenses</th>
              <th className="px-4 py-3 text-right font-medium">Sessions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-neutral-50">
                <td className="px-4 py-3">
                  <Link href={`/admin/users/${u.id}`} className="font-medium text-brand-dark hover:underline">{u.name}</Link>
                  <div className="text-xs text-neutral-500">{u.email}</div>
                </td>
                <td className="px-4 py-3"><UserBadges u={u} /></td>
                <td className="px-4 py-3 text-neutral-600">
                  {u.lastLoginCity && u.lastLoginCity !== "Unknown" ? `${u.lastLoginCity}, ${u.lastLoginCountry}` : u.signupCountry && u.signupCountry !== "Unknown" ? u.signupCountry : "—"}
                  {u.lastLoginAt && <div className="text-xs text-neutral-400">last login {u.lastLoginAt.toISOString().slice(0, 10)} UTC</div>}
                </td>
                <td className="px-4 py-3 text-neutral-600">{u.createdAt.toISOString().slice(0, 10)} UTC</td>
                <td className="px-4 py-3 text-right text-neutral-600">{u._count.memberships}</td>
                <td className="px-4 py-3 text-right text-neutral-600">{u._count.paidExpenses}</td>
                <td className="px-4 py-3 text-right text-neutral-600">{u._count.sessions}</td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-neutral-500">No users match.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="flex items-center justify-between text-sm text-neutral-500">
        <span>{total} user{total === 1 ? "" : "s"} · page {page} of {pages}</span>
        <span className="flex gap-2">
          {page > 1 && <Link className="text-brand-dark hover:underline" href={qs({ page: String(page - 1) })}>← Newer</Link>}
          {page < pages && <Link className="text-brand-dark hover:underline" href={qs({ page: String(page + 1) })}>Older →</Link>}
        </span>
      </div>
    </div>
  );
}
