import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getFriendRequests, getFriends, getGroupInvitations, getMyExpenses, getMyGroups, getMySettlements } from "@/lib/data";
import { dashboardTotals, myNet, pairwiseNets } from "@/lib/balances";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { formatMoney } from "@/lib/format";
import { myShareEntries, summarizeInsights } from "@/lib/insights";
import { Avatar } from "@/components/Avatar";
import { Button, Card } from "@/components/ui/ui";
import { BalanceRow, SettleRow } from "@/components/BalanceViz";
import { SplitCoin } from "@/components/SplitCoin";
import { CameraIcon, ScanReceiptButton } from "@/components/ScanReceipt";
import { flashText } from "@/lib/flash";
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
  const expenses = expensesRaw.map((e) => expenseToCurrency(e, cur));
  const settlements = settlementsRaw.map((s) => settlementToCurrency(s, cur));
  const nets = pairwiseNets(me.id, expenses, settlements);
  const totals = dashboardTotals(nets);

  const userById = new Map<string, { name: string; email: string; isPlaceholder: boolean }>();
  for (const e of expensesRaw) {
    userById.set(e.paidBy.id, e.paidBy);
    for (const s of e.splits) userById.set(s.user.id, s.user);
  }
  for (const s of settlementsRaw) {
    userById.set(s.fromUser.id, s.fromUser);
    userById.set(s.toUser.id, s.toUser);
  }

  const balanceRows = [...nets.entries()]
    .map(([userId, netCents]) => ({ userId, netCents }))
    .sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents));
  const queue = settleQueue(balanceRows, 3);
  const settledFriends = friends.filter((friend) => !nets.has(friend.id));
  const isNewUser = expensesRaw.length === 0 && groups.length === 0;
  const insights = summarizeInsights(myShareEntries(expensesRaw, me.id, cur), "this-month");
  const groupRows = groups.map((group) => ({
    group,
    net: myNet(me.id, group.expenses.map((e) => expenseToCurrency(e, group.baseCurrency)), group.settlements),
  }));
  const activeGroups = groupRows.filter(({ net }) => net !== 0);
  const settledGroups = groupRows.filter(({ net }) => net === 0);

  return (
    <div className="mx-auto max-w-[60rem] space-y-8">
      <h1 className="text-2xl font-bold">Dashboard</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      {invitations.length > 0 && (
        <Card className="border-brand/30 bg-brand-light/40">
          <h2 className="mb-2 font-semibold">Group invitations</h2>
          <div className="divide-y divide-brand/10">
            {invitations.map(({ group, invitedById, invitedByName }) => (
              <div key={group.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 basis-48 text-sm">
                  <strong>{group.name}</strong>{invitedByName ? <> — invited by {invitedByName}</> : null}
                </span>
                <form action={acceptGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit">Accept</Button>
                </form>
                <form action={declineGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit" variant="secondary">Decline</Button>
                </form>
                {invitedById && (
                  <form action={blockUserForm}>
                    <input type="hidden" name="friendId" value={invitedById} />
                    <Button type="submit" variant="ghost" className="text-neutral-400 hover:text-red-600">Block inviter</Button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {friendRequests.length > 0 && (
        <Card className="border-brand/30 bg-brand-light/40">
          <h2 className="mb-2 font-semibold">
            Friend requests
            <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">{friendRequests.length}</span>
          </h2>
          <div className="divide-y divide-brand/10">
            {friendRequests.map((requester) => (
              <div key={requester.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex min-w-0 flex-1 basis-56 items-center gap-3 text-sm">
                  <Avatar name={requester.name} seed={requester.email} size="balance" />
                  <span className="min-w-0">
                    <strong className="block truncate">{requester.name}</strong>
                    <span className="block truncate text-[13px] text-neutral-500">{requester.email}</span>
                  </span>
                </span>
                <form action={acceptFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit">Accept</Button>
                </form>
                <form action={declineFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit" variant="secondary">Decline</Button>
                </form>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Split Coin hero + settle queue in a left rail on desktop;
          balances, groups and insights in the right column. On phones
          the columns stack in the same reading order. */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-8">
          <Card className="px-5 py-6">
            <SplitCoin owedCents={totals.youAreOwed} oweCents={totals.youOwe} currency={cur} />
          </Card>

          {queue.length > 0 && (
            <section aria-label="Needs attention">
              <h2 className="mb-1 text-lg font-semibold">Needs attention</h2>
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
                {queue.map(({ userId, netCents }) => {
                  const u = userById.get(userId);
                  if (!u) return null;
                  const youPay = netCents < 0;
                  return (
                    <SettleRow
                      key={userId}
                      fromName={youPay ? "You" : u.name}
                      fromSeed={youPay ? me.email : u.email}
                      toName={youPay ? u.name : "You"}
                      toSeed={youPay ? u.email : me.email}
                      amountCents={Math.abs(netCents)}
                      currency={cur}
                      tone={youPay ? "owe" : "owed"}
                      action={
                        <Link href={`/settle?person=${userId}&back=/dashboard`}>
                          <Button variant={youPay ? "primary" : "secondary"}>Settle up</Button>
                        </Link>
                      }
                    />
                  );
                })}
              </div>
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-8">
          {!isNewUser && (
          <section aria-label="Balances">
            <h2 className="mb-1 text-lg font-semibold">Balances</h2>
            {balanceRows.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">You&rsquo;re all settled up.</p>
            ) : (
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
                {balanceRows.map(({ userId, netCents }) => {
                  const u = userById.get(userId);
                  if (!u) return null;
                  return (
                    <BalanceRow
                      key={userId}
                      name={u.name}
                      seed={u.email}
                      note={u.isPlaceholder ? "(invited)" : undefined}
                      direction={netCents > 0 ? "owes you" : "you owe"}
                      amountCents={netCents}
                      currency={cur}
                      tone={netCents > 0 ? "owed" : "owe"}
                      href={`/friends/${userId}`}
                    />
                  );
                })}
              </div>
            )}
            {settledFriends.length > 0 && balanceRows.length > 0 && (
              <p className="mt-2 px-2 text-[13px] text-neutral-400">
                Settled up with {settledFriends.length <= 3 ? settledFriends.map((friend) => friend.name).join(", ") : `${settledFriends.length} friends`}
              </p>
            )}
          </section>
          )}

      {isNewUser && (
        <Card className="p-6">
          <h2 className="mb-1 text-lg font-semibold">Start with a friend or a group</h2>
          <p className="mb-4 max-w-md text-sm text-neutral-600">Add a friend by email or create a group, then record your first shared expense.</p>
          <div className="flex flex-wrap gap-2">
            <Link href="/friends"><Button>Add a friend</Button></Link>
            <Link href="/groups"><Button variant="secondary">Create a group</Button></Link>
          </div>
        </Card>
      )}

      <section aria-label="Your groups">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Groups</h2>
          <Link href="/groups" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">View all</Link>
        </div>
        {groups.length === 0 ? (
          <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">
            No groups yet. <Link href="/groups" className="font-semibold text-brand hover:underline">Create a group</Link>
          </p>
        ) : (
          <>
            {activeGroups.length > 0 && (
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
                {activeGroups.map(({ group, net }) => (
                  <Link key={group.id} href={`/groups/${group.id}`} className="flex min-h-[52px] items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-neutral-50 md:min-h-12">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-sm font-bold text-brand-dark">{group.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium">{group.name}</span>
                      <span className="block text-[13px] text-neutral-500">{net > 0 ? "you are owed" : "you owe"}</span>
                    </span>
                    <span className={net > 0 ? "shrink-0 text-base font-semibold tabular-nums text-brand" : "shrink-0 text-base font-semibold tabular-nums text-owe"}>
                      {formatMoney(Math.abs(net), group.baseCurrency)}
                    </span>
                    <span aria-hidden="true" className="text-neutral-300">›</span>
                  </Link>
                ))}
              </div>
            )}
            {settledGroups.length > 0 && (
              <p className="mt-2 px-2 text-[13px] text-neutral-400">
                Settled up in {settledGroups.length <= 3 ? settledGroups.map(({ group }) => group.name).join(", ") : `${settledGroups.length} groups`}
              </p>
            )}
          </>
        )}
      </section>

      {!isNewUser && (
        <ScanReceiptButton className="flex w-full items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left transition duration-150 hover:bg-brand-light/50 active:scale-[0.99]">
          <CameraIcon className="h-7 w-7 shrink-0 text-brand-dark" />
          <span className="min-w-0 flex-1">
            <strong className="block text-base">Scan a receipt</strong>
            <span className="block text-[13px] text-neutral-500">Start an expense from a photo. Scanning runs on your device.</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-brand-dark">Scan</span>
        </ScanReceiptButton>
      )}

      {!isNewUser && (
        <section aria-label="Your spending" className="rounded-2xl bg-white px-5 py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Your spending</h2>
              <p className="mt-2 text-[32px] font-semibold leading-tight tracking-tight tabular-nums">
                {formatMoney(insights.thisMonthTotalCents, cur)}
              </p>
              <p className="mt-1 text-sm text-neutral-500">
                {insights.thisMonthTopCategory
                  ? `${insights.thisMonthTopCategory.name} is your top category this month, ${formatMoney(insights.thisMonthTopCategory.cents, cur)}.`
                  : "No shared spending yet this month."}
              </p>
            </div>
            <Link href="/insights" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">
              See insights
            </Link>
          </div>
        </section>
      )}
        </div>
      </div>
    </div>
  );
}
