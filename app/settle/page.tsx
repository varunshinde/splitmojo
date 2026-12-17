import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { findFriendship, getMyExpenses, getMyGroups, getMySettlements } from "@/lib/data";
import { pairwiseNets } from "@/lib/balances";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { groupSettlePlan, scopeBreakdown, type ScopeKey } from "@/lib/scopes";
import { formatMoney } from "@/lib/format";
import { safeBackPath } from "@/lib/validate";
import { Avatar } from "@/components/Avatar";
import { buttonClass, Card } from "@/components/ui/ui";
import { SettleRitual } from "@/components/SettleRitual";
export const dynamic = "force-dynamic";

// Settle up, scope-aware (#125). Without parameters: one row per
// scope — outside-groups balances per person plus each group's
// settle-plan rows involving you, labeled by scope. With ?person=:
// the ritual with a scope selector (default = the scope you came
// from). Group context adds ?group=<id>; membership is re-validated
// here and again in the recording action, which recomputes scopes
// and allocation server-side. Recording starts PENDING either way.
export default async function SettlePage({
  searchParams,
}: {
  searchParams: Promise<{ person?: string; group?: string; amountCents?: string; youPay?: string; back?: string }>;
}) {
  const me = await requireUser();
  const sp = await searchParams;
  const cur = me.defaultCurrency;
  const [expensesRaw, settlementsRaw, groups] = await Promise.all([
    getMyExpenses(me.id),
    getMySettlements(me.id),
    getMyGroups(me.id),
  ]);
  const userById = new Map<string, { name: string; email: string }>();
  for (const e of expensesRaw) {
    userById.set(e.paidBy.id, e.paidBy);
    for (const s of e.splits) userById.set(s.user.id, s.user);
  }
  for (const s of settlementsRaw) {
    userById.set(s.fromUser.id, s.fromUser);
    userById.set(s.toUser.id, s.toUser);
  }
  for (const g of groups) {
    for (const m of g.members) userById.set(m.userId, m.user);
  }
  const back = sp.back ? safeBackPath(sp.back) : null;

  const breakdownFor = (otherId: string, currency: string) => {
    const sharedGroups = groups.filter((g) =>
      g.members.some((m) => m.userId === otherId && m.status === "MEMBER"),
    );
    return scopeBreakdown(
      me.id,
      otherId,
      expensesRaw
        .filter((e) => !e.groupId && ((e.paidById === me.id && e.splits.some((s) => s.userId === otherId)) || (e.paidById === otherId && e.splits.some((s) => s.userId === me.id))))
        .map((e) => expenseToCurrency(e, currency)),
      settlementsRaw
        .filter((s) => !s.groupId && ((s.fromUserId === me.id && s.toUserId === otherId) || (s.fromUserId === otherId && s.toUserId === me.id)))
        .map((s) => settlementToCurrency(s, currency)),
      sharedGroups.map((g) => ({
        id: g.id,
        name: g.name,
        expenses: g.expenses.map((e) => expenseToCurrency(e, currency)),
        settlements: g.settlements.map((s) => settlementToCurrency(s, currency)),
      })),
    );
  };

  // --- Preselected person: the ritual -------------------------------------
  const personId = sp.person && sp.person !== me.id ? sp.person : null;
  if (personId) {
    let originGroup: (typeof groups)[number] | null = null;
    if (sp.group) {
      originGroup = groups.find((g) => g.id === sp.group) ?? null;
      const otherIsMember = originGroup?.members.some((m) => m.userId === personId && m.status === "MEMBER");
      if (!originGroup || !otherIsMember) {
        // An explicitly requested group scope that fails validation
        // errors visibly — never silently degrade to another scope.
        return (
          <div className="mx-auto max-w-xl space-y-4">
            <Link href={back ?? "/settle"} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">
              ← All balances
            </Link>
            <h1 className="text-2xl font-bold">Settle up</h1>
            <Card className="px-5 py-6">
              <p className="text-sm text-neutral-600">
                That group settle link isn&rsquo;t available — you may no longer share that group with this person.
                Pick a balance below instead; nothing was recorded.
              </p>
              <div className="mt-4">
                <Link href="/settle" className={buttonClass()}>See all balances</Link>
              </div>
            </Card>
          </div>
        );
      }
    }

    const currency = originGroup ? originGroup.baseCurrency : cur;
    const { rows, totalCents } = breakdownFor(personId, currency);
    const nonzeroRows = rows.filter((row) => row.netCents !== 0);
    let other = userById.get(personId);
    if (!other) {
      const friendship = await findFriendship(me.id, personId).catch(() => null);
      if (friendship && friendship.status !== "BLOCKED") {
        const u = await prisma.user.findUnique({ where: { id: personId }, select: { name: true, email: true } });
        if (u) other = u;
      }
    }
    if (other) {
      const defaultScopeKey: ScopeKey = originGroup ? `group:${originGroup.id}` : "outside";
      const originRow = rows.find((row) => row.key === defaultScopeKey);
      const pending = settlementsRaw.filter(
        (s) =>
          s.status === "PENDING" &&
          ((s.fromUserId === me.id && s.toUserId === personId) || (s.fromUserId === personId && s.toUserId === me.id)),
      );
      return (
        <div className="mx-auto max-w-xl space-y-4">
          <Link
            href={back ?? (originGroup ? `/groups/${originGroup.id}?tab=balances` : "/settle")}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0"
          >
            ← {originGroup ? `Back to ${originGroup.name}` : back ? "Back" : "All balances"}
          </Link>
          <h1 className="text-2xl font-bold">
            {originGroup ? `Settle up in ${originGroup.name}` : `Settle up with ${other.name}`}
          </h1>
          {originGroup && originRow && originRow.netCents === 0 && nonzeroRows.length > 0 && (
            <p className="rounded-xl bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
              You&rsquo;re settled with {other.name} in {originGroup.name}. The balance below is in another scope.
            </p>
          )}
          {pending.length > 0 && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {pending.length} pending payment{pending.length === 1 ? "" : "s"} with {other.name} (
              {pending
                .map((s) => `${formatMoney(s.amountInCents, s.currency)} ${s.groupId ? `in ${s.group?.name ?? "a group"}` : "outside groups"}`)
                .join(", ")}
              ) {pending.length === 1 ? "isn't" : "aren't"} counted yet — recording again could double-pay once confirmed.
            </p>
          )}
          {nonzeroRows.length === 0 ? (
            <Card className="px-5 py-6 text-center">
              <div className="flex justify-center">
                <Avatar name={other.name} seed={other.email} size="xl" />
              </div>
              <p className="mt-3 text-lg font-semibold">You&rsquo;re settled up with {other.name}</p>
              <p className="mt-1 text-sm text-neutral-500">
                No outstanding balance in any scope{originGroup ? `, including ${originGroup.name}` : ""}.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Link href={`/friends/${personId}`} className={buttonClass("secondary")}>View history</Link>
                <Link href={`/expenses/new?friend=${personId}`} className={buttonClass()}>+ Add expense</Link>
              </div>
            </Card>
          ) : (
            <Card className="px-5 py-6">
              {nonzeroRows.length > 1 && (
                <p className="mb-4 text-sm text-neutral-500">
                  {other.name} and you have balances in more than one scope. Overall{" "}
                  {totalCents === 0
                    ? "they offset each other"
                    : totalCents > 0
                      ? `${other.name} owes you ${formatMoney(totalCents, currency)}`
                      : `you owe ${other.name} ${formatMoney(-totalCents, currency)}`}
                  {" "}— pick what this payment settles.
                </p>
              )}
              <SettleRitual
                meId={me.id}
                meName={me.name}
                meEmail={me.email}
                otherId={personId}
                otherName={other.name}
                otherEmail={other.email}
                currency={currency}
                back={back ?? (originGroup ? `/groups/${originGroup.id}?tab=balances` : `/friends/${personId}`)}
                scopes={rows}
                defaultScopeKey={defaultScopeKey}
              />
            </Card>
          )}
        </div>
      );
    }
  }

  // --- Chooser: every outstanding scope -----------------------------------
  const outsideNets = pairwiseNets(
    me.id,
    expensesRaw.filter((e) => !e.groupId).map((e) => expenseToCurrency(e, cur)),
    settlementsRaw.filter((s) => !s.groupId).map((s) => settlementToCurrency(s, cur)),
  );
  interface ChooserRow {
    key: string;
    otherId: string;
    netCents: number;
    scopeLabel: string;
    href: string;
  }
  const chooserRows: ChooserRow[] = [];
  for (const [otherId, net] of outsideNets) {
    chooserRows.push({
      key: `outside:${otherId}`,
      otherId,
      netCents: net,
      scopeLabel: "Outside groups",
      href: `/settle?person=${otherId}`,
    });
  }
  for (const group of groups) {
    const { plan } = groupSettlePlan(
      group.expenses.map((e) => expenseToCurrency(e, cur)),
      group.settlements.map((s) => settlementToCurrency(s, cur)),
    );
    for (const transfer of plan) {
      if (transfer.from !== me.id && transfer.to !== me.id) continue;
      const otherId = transfer.from === me.id ? transfer.to : transfer.from;
      chooserRows.push({
        key: `group:${group.id}:${otherId}`,
        otherId,
        netCents: transfer.to === me.id ? transfer.amountInCents : -transfer.amountInCents,
        scopeLabel: `In ${group.name}`,
        href: `/settle?person=${otherId}&group=${group.id}&back=${encodeURIComponent(`/groups/${group.id}?tab=balances`)}`,
      });
    }
  }
  chooserRows.sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents));

  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settle up</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Each row is one scope — a group, or outside groups. Pick one to record a payment made outside the app.
          They confirm it before balances move.
        </p>
      </div>
      {chooserRows.length === 0 ? (
        <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">You&rsquo;re all settled up, in every scope.</p>
      ) : (
        <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
          {chooserRows.map((row) => {
            const u = userById.get(row.otherId);
            if (!u) return null;
            return (
              <Link
                key={row.key}
                href={row.href}
                className="flex min-h-[64px] items-center gap-3 rounded-xl px-2 py-3 transition duration-150 hover:bg-neutral-50 active:scale-[0.99]"
              >
                <Avatar name={u.name} seed={u.email} size="balance" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-ink">{u.name}</span>
                  <span className="block truncate text-[13px] text-neutral-500">
                    {row.netCents > 0 ? `${u.name} owes you` : `You owe ${u.name}`} · {row.scopeLabel}
                  </span>
                </span>
                <span className={row.netCents > 0 ? "shrink-0 whitespace-nowrap text-base font-semibold tabular-nums text-brand" : "shrink-0 whitespace-nowrap text-base font-semibold tabular-nums text-owe"}>
                  {formatMoney(Math.abs(row.netCents), cur)}
                </span>
                <span aria-hidden="true" className="shrink-0 text-neutral-300">›</span>
              </Link>
            );
          })}
        </div>
      )}
      <p className="text-center text-sm text-neutral-500">
        Looking for a specific friend?{" "}
        <Link href="/friends" className="font-semibold text-brand hover:underline">Open Friends</Link>
      </p>
    </div>
  );
}
