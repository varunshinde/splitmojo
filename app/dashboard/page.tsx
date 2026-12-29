import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getFriendRequests, getFriends, getGroupInvitations, getMyExpenses, getMyGroups, getMySettlements } from "@/lib/data";
import { dashboardTotals, myNet, pairwiseNets } from "@/lib/balances";
import { groupSettlePlan, scopeBreakdown } from "@/lib/scopes";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { myShareEntries, summarizeInsights } from "@/lib/insights";
import { getViewerCalendarNow } from "@/lib/viewer-time-server";
import { Avatar } from "@/components/Avatar";
import { Button, buttonClass, Card } from "@/components/ui/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { BalanceRow, SettleRow } from "@/components/BalanceViz";
import { SplitCoin } from "@/components/SplitCoin";
import { ScanActionCluster } from "@/components/ScanActionCluster";
import { flashText } from "@/lib/flash";
import { userLabel } from "@/lib/activity-render";
import { settleQueue } from "@/lib/balance-viz";
import { acceptFriendForm, acceptGroupInviteForm, blockUserForm, declineFriendForm, declineGroupInviteForm } from "../actions";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const cur = me.defaultCurrency;
  const [expensesRaw, settlementsRaw, groups, invitations, friendReq, friends] = await Promise.all([
    getMyExpenses(me.id),
    getMySettlements(me.id),
    getMyGroups(me.id),
    getGroupInvitations(me.id),
    getFriendRequests(me.id),
    getFriends(me.id),
  ]);
  const friendRequests = friendReq.incoming;
  // Settlement scopes (#125): my position is outside-groups pairwise
  // nets plus each group's pool net — never raw pairwise netting of
  // group settlements, which invents phantom demands after a
  // simplified group payment.
  const outsideNets = pairwiseNets(
    me.id,
    expensesRaw.filter((e) => !e.groupId).map((e) => expenseToCurrency(e, cur)),
    settlementsRaw.filter((s) => !s.groupId).map((s) => settlementToCurrency(s, cur)),
  );
  const groupPositions = groups.map((group) => {
    const { nets: memberNets, plan } = groupSettlePlan(
      group.expenses.map((e) => expenseToCurrency(e, cur)),
      group.settlements.map((x) => settlementToCurrency(x, cur)),
    );
    return { group, myNetCents: memberNets.get(me.id) ?? 0, plan };
  });
  const scopePositions = new Map<string, number>();
  for (const [userId, net] of outsideNets) scopePositions.set(`outside:${userId}`, net);
  for (const { group, myNetCents } of groupPositions) {
    if (myNetCents !== 0) scopePositions.set(`group:${group.id}`, myNetCents);
  }
  const totals = dashboardTotals(scopePositions);

  const userById = new Map<string, { name: string; email: string; isPlaceholder: boolean }>();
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
  // Per-person overall = outside + group plan transfers with them,
  // with the scope split spelled out under each row.
  const personIds = new Set<string>([...outsideNets.keys()]);
  for (const { plan } of groupPositions) {
    for (const t of plan) {
      if (t.from === me.id) personIds.add(t.to);
      if (t.to === me.id) personIds.add(t.from);
    }
  }
  const personScopes = new Map(
    [...personIds].map((otherId) => [
      otherId,
      scopeBreakdown(
        me.id,
        otherId,
        expensesRaw
          .filter((e) => !e.groupId && ((e.paidById === me.id && e.splits.some((x) => x.userId === otherId)) || (e.paidById === otherId && e.splits.some((x) => x.userId === me.id))))
          .map((e) => expenseToCurrency(e, cur)),
        settlementsRaw
          .filter((x) => !x.groupId && ((x.fromUserId === me.id && x.toUserId === otherId) || (x.fromUserId === otherId && x.toUserId === me.id)))
          .map((x) => settlementToCurrency(x, cur)),
        groups
          .filter((g) => g.members.some((m) => m.userId === otherId && m.status === "MEMBER"))
          .map((g) => ({
            id: g.id,
            name: g.name,
            expenses: g.expenses.map((e) => expenseToCurrency(e, cur)),
            settlements: g.settlements.map((x) => settlementToCurrency(x, cur)),
          })),
      ),
    ]),
  );
  const balanceRows = [...personScopes.entries()]
    .filter(([, breakdown]) => breakdown.rows.some((row) => row.netCents !== 0))
    .map(([userId, breakdown]) => ({ userId, netCents: breakdown.totalCents, breakdown }))
    .sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents));
  // Needs attention is scope rows, not blended people: a group plan
  // row and an outside row for the same person are separate actions.
  const queueRows = [
    ...[...outsideNets.entries()].map(([userId, netCents]) => ({
      userId, netCents, scopeLabel: "Outside groups", href: `/settle?person=${userId}&back=/dashboard`,
    })),
    ...groupPositions.flatMap(({ group, plan }) =>
      plan
        .filter((t) => t.from === me.id || t.to === me.id)
        .map((t) => {
          const otherId = t.from === me.id ? t.to : t.from;
          return {
            userId: otherId,
            netCents: t.to === me.id ? t.amountInCents : -t.amountInCents,
            scopeLabel: `In ${group.name}`,
            href: `/settle?person=${otherId}&group=${group.id}&back=/dashboard`,
          };
        }),
    ),
  ];
  const queue = settleQueue(queueRows, 3);
  const queueTotal = queueRows.filter((row) => row.netCents !== 0).length;
  const settledFriends = friends.filter((friend) => {
    const breakdown = personScopes.get(friend.id);
    return !breakdown || breakdown.rows.every((row) => row.netCents === 0);
  });
  const isNewUser = expensesRaw.length === 0 && groups.length === 0;
  // #193: truly empty = nobody to split with yet (pending outgoing
  // requests count, they are shareable). Only then do the Scan/Add
  // doors hide and the Start card lead.
  const isTrulyEmpty = isNewUser && friends.length === 0 && friendReq.outgoing.length === 0;
  // #146: dashboard "this month" must agree with Insights — viewer-local calendar.
  const insights = summarizeInsights(myShareEntries(expensesRaw, me.id, cur), "this-month", await getViewerCalendarNow());
  const groupRows = groups.map((group) => ({
    group,
    net: myNet(me.id, group.expenses.map((e) => expenseToCurrency(e, group.baseCurrency)), group.settlements.map((x) => settlementToCurrency(x, group.baseCurrency))),
  }));
  const activeGroups = groupRows.filter(({ net }) => net !== 0);
  const settledGroups = groupRows.filter(({ net }) => net === 0);

  return (
    <div className="mx-auto max-w-[60rem] space-y-8">
      <h1 className="text-2xl font-bold">Dashboard</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      {(invitations.length > 0 || friendRequests.length > 0) && (
        <Card className="-mb-4 border-brand/30 bg-brand-light/40 p-3">
          <h2 className="mb-1 font-semibold">
            Invitations
            <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-onbrand">{invitations.length + friendRequests.length}</span>
          </h2>
          <div className="divide-y divide-brand/10">
            {invitations.map(({ group, invitedById, invitedByName }) => (
              <div key={group.id} className="py-2">
                {/* #298: group and friend rows scan as siblings — same
                    leading tile the Groups card uses, name + kind, and
                    a subline. Every action carries a contextual
                    accessible name; visible labels stay short. */}
                <span className="flex min-w-0 items-center gap-3 text-sm">
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-sm font-bold text-brand-dark">{group.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0">
                    <strong className="block break-words">{group.name} <span className="font-normal text-neutral-500">· group invitation</span></strong>
                    {invitedByName && <span className="block break-words text-[13px] text-neutral-500">Invited by {invitedByName}</span>}
                  </span>
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                <form action={acceptGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit" aria-label={`Accept group invitation to ${group.name}`}>Accept</Button>
                </form>
                <form action={declineGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit" variant="secondary" aria-label={`Decline group invitation to ${group.name}`}>Decline</Button>
                </form>
                {invitedById && (
                  <form action={blockUserForm}>
                    <input type="hidden" name="friendId" value={invitedById} />
                    <ConfirmButton variant="ghost" className="whitespace-nowrap px-2 text-red-700" ariaLabel={`Block ${invitedByName ?? "the inviter"}`} confirmMessage={`Block ${invitedByName ?? "the inviter"}? They won't be able to send you friend requests or add you to groups. You can unblock them later from the Friends page.`}>Block inviter</ConfirmButton>
                  </form>
                )}
                </div>
              </div>
            ))}

            {friendRequests.map((requester) => (
              <div key={requester.id} className="py-2">
                <span className="flex min-w-0 items-center gap-3 text-sm">
                  <Avatar name={requester.name} seed={requester.email} size="balance" />
                  <span className="min-w-0">
                    <strong className="block break-words">{requester.name} <span className="font-normal text-neutral-500">· friend request</span></strong>
                    <span className="block break-all text-[13px] text-neutral-500">{requester.email}</span>
                  </span>
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                <form action={acceptFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit" aria-label={`Accept friend request from ${requester.name}`}>Accept</Button>
                </form>
                <form action={declineFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit" variant="secondary" aria-label={`Decline friend request from ${requester.name}`}>Decline</Button>
                </form>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Split Coin hero + settle queue in a left rail on desktop;
          balances and groups in the right column. On phones
          the columns stack in the same reading order. One alignment
          system (#238): all four blocks are headed cards, column gap
          32px, section gap 24px, coin + actions attached at 12px. */}
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0 space-y-6">
          <div className="space-y-3">
          <Card className="px-5 py-6">
            <SplitCoin owedCents={totals.youAreOwed} oweCents={totals.youOwe} currency={cur} />
          </Card>

          {/* One action cluster, two equal doors — scan is one tap
              from the top of the dashboard, no banner card below. */}
          {isTrulyEmpty ? (
            <Card className="p-6">
              <h2 className="mb-1 text-lg font-semibold">Start with a friend or a group</h2>
              <p className="mb-4 max-w-md text-sm text-neutral-600">Add a friend by email or create a group, then record your first shared expense.</p>
              <div className="flex flex-wrap gap-2">
                <Link href="/friends" className={buttonClass()}>Add a friend</Link>
                <Link href="/groups" className={buttonClass("secondary")}>Create a group</Link>
              </div>
            </Card>
          ) : (
            <ScanActionCluster />
          )}
          </div>

          {queue.length > 0 && (
            <section aria-label="Needs attention" className="rounded-2xl border border-neutral-200/80 bg-white px-2 pb-2">
              <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-neutral-100 px-2">
                <h2 className="text-lg font-semibold leading-7">Needs attention</h2>
              </div>
              <div className="divide-y divide-neutral-100">
                {queue.map(({ userId, netCents, scopeLabel, href }) => {
                  const u = userById.get(userId);
                  if (!u) return null;
                  const youPay = netCents < 0;
                  // #312 sibling: placeholder identity is the invited
                  // email with an @ avatar, never the raw stored name.
                  const label = userLabel({ id: userId, ...u }, me.id);
                  const glyph = u.isPlaceholder && label === u.email ? "@" : undefined;
                  return (
                    <SettleRow
                      key={href}
                      fromName={youPay ? "You" : label}
                      fromSeed={youPay ? me.email : u.email}
                      fromAvatarName={youPay ? me.name : undefined}
                      fromGlyph={youPay ? undefined : glyph}
                      toName={youPay ? label : "You"}
                      toSeed={youPay ? u.email : me.email}
                      toAvatarName={youPay ? undefined : me.name}
                      toGlyph={youPay ? glyph : undefined}
                      amountCents={Math.abs(netCents)}
                      currency={cur}
                      tone={youPay ? "owe" : "owed"}
                      scopeLabel={scopeLabel}
                      action={
                        <Link href={href} aria-label={`Settle up with ${label} — ${youPay ? "you owe" : "owes you"} ${formatMoney(Math.abs(netCents), cur)} — ${scopeLabel}`} className={buttonClass(youPay ? "primary" : "secondary")}>Settle up</Link>
                      }
                    />
                  );
                })}
              </div>
              {queueTotal > queue.length && (
                /* #297: Balances aggregates per person, so omitted
                   scopes have no settle row there, and on desktop it
                   is not "below" either. The settle chooser lists
                   every scope with its own row — link there. */
                <Link href="/settle" className="flex min-h-11 items-center border-t border-neutral-100 px-2 text-[13px] font-semibold text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                  Showing {queue.length} of {queueTotal} — see all {queueTotal} balances to settle
                </Link>
              )}
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          {!isNewUser && (
          <section aria-label="Balances" className="rounded-2xl border border-neutral-200/80 bg-white px-2 pb-2">
            <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-neutral-100 px-2">
              <h2 className="text-lg font-semibold leading-7">Balances</h2>
            </div>
            {balanceRows.length === 0 ? (
              <p className="px-2 py-4 text-sm text-neutral-500">You&rsquo;re all settled up.</p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {balanceRows.map(({ userId, netCents, breakdown }) => {
                  const u = userById.get(userId);
                  if (!u) return null;
                  const scopeSegments = breakdown.rows
                    .filter((row) => row.netCents !== 0)
                    .map((row) => `${row.label === "Outside groups" ? "Outside" : row.label.startsWith("In ") ? row.label.slice(3) : row.label} ${row.netCents > 0 ? "+" : "−"}${formatMoneySymbol(Math.abs(row.netCents), cur)}`);
                  const scopeNote = scopeSegments.join(" · ");
                  const lead = netCents > 0 ? "owes you" : netCents < 0 ? "you owe" : "scopes offset";
                  const label = userLabel({ id: userId, ...u }, me.id);
                  return (
                    <BalanceRow
                      key={userId}
                      name={label}
                      avatarGlyph={u.isPlaceholder && label === u.email ? "@" : undefined}
                      seed={u.email}
                      note={u.isPlaceholder ? "(invited)" : undefined}
                      direction={`${lead} · ${scopeNote}`}
                      directionSegments={[lead, ...scopeSegments]}
                      reserveDirection
                      amountCents={netCents}
                      currency={cur}
                      tone={netCents > 0 ? "owed" : netCents < 0 ? "owe" : "settled"}
                      href={`/friends/${userId}`}
                    />
                  );
                })}
              </div>
            )}
            {settledFriends.length > 0 && balanceRows.length > 0 && (
              <p className="border-t border-neutral-100 px-2 pb-1 pt-3 text-[13px] text-neutral-400">
                Settled up with {settledFriends.length <= 3 ? settledFriends.map((friend) => userLabel(friend, me.id)).join(", ") : `${settledFriends.length} friends`}
              </p>
            )}
          </section>
          )}

      {isNewUser && !isTrulyEmpty && (
        <Card className="p-6">
          <h2 className="mb-1 text-lg font-semibold">Start with a friend or a group</h2>
          <p className="mb-4 max-w-md text-sm text-neutral-600">Add a friend by email or create a group, then record your first shared expense.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/friends" className={buttonClass()}>Add a friend</Link>
            <Link href="/groups" className={buttonClass("secondary")}>Create a group</Link>
          </div>
        </Card>
      )}

      {!isTrulyEmpty && (
      <section aria-label="Your groups" className="rounded-2xl border border-neutral-200/80 bg-white px-2 pb-2">
        <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-neutral-100 px-2">
          <h2 className="text-lg font-semibold leading-7">Groups</h2>
          {groups.length > 0 && (
            <Link href="/groups" className="inline-flex min-h-11 items-center rounded-lg px-1 text-sm font-semibold text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">View all</Link>
          )}
        </div>
        {groups.length === 0 ? (
          <p className="px-2 py-4 text-sm text-neutral-500">
            No groups yet.{!isNewUser && <> <Link href="/groups" className="inline-flex min-h-11 items-center rounded-lg px-1 font-semibold text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-0">Create a group</Link></>}
          </p>
        ) : (
          <>
            {activeGroups.length > 0 && (
              <div className="divide-y divide-neutral-100">
                {activeGroups.map(({ group, net }) => (
                  <Link key={group.id} href={`/groups/${group.id}`} className="flex min-h-[76px] items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-sm font-bold text-brand-dark">{group.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium leading-5">{group.name}</span>
                      <span className="block text-[13px] leading-5 text-neutral-500">{net > 0 ? "you are owed" : "you owe"}</span>
                    </span>
                    <span className={net > 0 ? "shrink-0 text-base font-semibold tabular-nums text-brand" : "shrink-0 text-base font-semibold tabular-nums text-owe"}>
                      {formatMoneySymbol(Math.abs(net), group.baseCurrency)}
                    </span>
                    <span aria-hidden="true" className="text-neutral-300">›</span>
                  </Link>
                ))}
              </div>
            )}
            {settledGroups.length > 0 && (
              <p className={`${activeGroups.length > 0 ? "border-t border-neutral-100 " : ""}px-2 pb-1 pt-3 text-[13px] text-neutral-400`}>
                Settled up in {settledGroups.length <= 3 ? settledGroups.map(({ group }) => group.name).join(", ") : `${settledGroups.length} groups`}
              </p>
            )}
          </>
        )}
      </section>
      )}

      {/* #137: Insights doorway is mobile-only — at md+ the sidebar
          already links Insights, so a spending card there is an
          orphan competing with the coin. On phones (no Insights tab)
          one slim whole-row link: name, literal subline, ink amount
          (teal/orange mean owed/owe, never spending). */}
      {!isNewUser && (
        <Link
          href="/insights"
          aria-label={`Insights: your share this month ${formatMoney(insights.thisMonthTotalCents, cur)}`}
          className="flex min-h-[76px] items-center gap-3 rounded-2xl border border-neutral-200/80 bg-white px-4 py-3 transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:hidden"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">Insights</span>
            <span className="block break-words text-[13px] text-neutral-500">
              {insights.thisMonthTopCategory
                ? `Your share this month · Top: ${insights.thisMonthTopCategory.name} ${formatMoneySymbol(insights.thisMonthTopCategory.cents, cur)}`
                : "No shared spending yet this month"}
            </span>
          </span>
          <span className="shrink-0 text-base font-semibold tabular-nums">
            {formatMoneySymbol(insights.thisMonthTotalCents, cur)}
          </span>
          <span aria-hidden="true" className="text-neutral-300">›</span>
        </Link>
      )}
        </div>
      </div>
    </div>
  );
}
