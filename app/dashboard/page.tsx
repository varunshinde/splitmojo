import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getFriendRequests, getGroupInvitations, getMyExpenses, getMyGroups, getMySettlements } from "@/lib/data";
import { dashboardTotals, myNet, pairwiseNets } from "@/lib/balances";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { convertCurrency } from "@/lib/currency";
import { DonutChart, MonthlyBars } from "@/components/Charts";
import { formatMoney } from "@/lib/format";
import { Avatar } from "@/components/Avatar";
import { Button, Card } from "@/components/ui/ui";
import { BalanceHero, DivergingBalanceRow, SettleCard } from "@/components/BalanceViz";
import { CameraIcon, ScanReceiptButton } from "@/components/ScanReceipt";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { flashText } from "@/lib/flash";
import { maxAbsBalance, settleQueue } from "@/lib/balance-viz";
import { acceptFriendForm, acceptGroupInviteForm, blockUserForm, declineFriendForm, declineGroupInviteForm } from "../actions";
export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ notice?: string; error?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const cur = me.defaultCurrency;
  const [expensesRaw, settlementsRaw, groups, invitations, friendReq] = await Promise.all([
    getMyExpenses(me.id),
    getMySettlements(me.id),
    getMyGroups(me.id),
    getGroupInvitations(me.id),
    getFriendRequests(me.id),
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
  // One balance list, largest magnitude first (either direction), plus
  // the top-3 "needs attention" settle queue drawn from the same rows.
  const balanceRows = [...nets.entries()]
    .map(([userId, netCents]) => ({ userId, netCents }))
    .sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents));
  const queue = settleQueue(balanceRows, 3);
  const maxAbs = maxAbsBalance(balanceRows.map((r) => r.netCents));
  const isNewUser = expensesRaw.length === 0 && groups.length === 0;

  // Personal insights: MY share of every non-voided expense (converted to my
  // default currency), by category and by month, plus my largest shares.
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const myCatMap = new Map<string, number>();
  const myMonthMap = new Map<string, number>();
  const myShares: { id: string; description: string; cents: number; date: Date; where: string; href: string }[] = [];
  for (const e of expensesRaw) {
    if (e.voidedAt) continue;
    const mine = e.splits.find((s) => s.userId === me.id);
    if (!mine || mine.amountOwedInCents <= 0) continue;
    const cents = convertCurrency(mine.amountOwedInCents, e.currency, cur);
    myCatMap.set(e.category, (myCatMap.get(e.category) ?? 0) + cents / 100);
    const mk = e.date.toISOString().slice(0, 7);
    myMonthMap.set(mk, (myMonthMap.get(mk) ?? 0) + cents / 100);
    myShares.push({ id: e.id, description: e.description, cents, date: e.date, where: e.group ? e.group.name : "Friend expense", href: e.group ? `/groups/${e.group.id}` : `/receipts/${e.id}` });
  }
  const myByMonth = [...myMonthMap.entries()].sort().slice(-6).map(([key, amount]) => ({ month: `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, amount }));
  const myByCategory = [...myCatMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  const myLargest = [...myShares].sort((a, b) => b.cents - a.cents).slice(0, 5);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Dashboard</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      {invitations.length > 0 && (
        <Card className="border-brand/40 bg-brand-light/40">
          <h2 className="mb-2 font-semibold">Group invitations</h2>
          <div className="space-y-2">
            {invitations.map(({ group, invitedById, invitedByName }) => (
              <div key={group.id} className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1 basis-48 text-sm">
                  <strong>{group.name}</strong>{invitedByName ? <> — invited by {invitedByName}</> : null}
                </span>
                <form action={acceptGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit" className="px-3 py-1.5 text-xs">Accept</Button>
                </form>
                <form action={declineGroupInviteForm}>
                  <input type="hidden" name="groupId" value={group.id} />
                  <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">Decline</Button>
                </form>
                {invitedById && (
                  <form action={blockUserForm}>
                    <input type="hidden" name="friendId" value={invitedById} />
                    <Button type="submit" variant="ghost" className="px-3 py-1.5 text-xs text-neutral-400 hover:text-red-600">Block inviter</Button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {friendRequests.length > 0 && (
        <Card className="border-brand/40 bg-brand-light/40">
          <h2 className="mb-2 font-semibold">
            Friend requests
            <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">{friendRequests.length}</span>
          </h2>
          <div className="space-y-2">
            {friendRequests.map((requester) => (
              <div key={requester.id} className="flex flex-wrap items-center gap-3">
                <span className="flex min-w-0 flex-1 basis-48 items-center gap-2 text-sm">
                  <Avatar name={requester.name} seed={requester.email} size="sm" />
                  <span className="truncate"><strong>{requester.name}</strong> <span className="text-neutral-500">({requester.email}) wants to split expenses with you</span></span>
                </span>
                <form action={acceptFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit" className="px-3 py-1.5 text-xs">Accept</Button>
                </form>
                <form action={declineFriendForm}>
                  <input type="hidden" name="friendId" value={requester.id} />
                  <input type="hidden" name="back" value="/dashboard" />
                  <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">Decline</Button>
                </form>
              </div>
            ))}
          </div>
        </Card>
      )}

      {!isNewUser && (
        <>
          <BalanceHero totalCents={totals.total} youOweCents={totals.youOwe} youAreOwedCents={totals.youAreOwed} currency={cur} />

          {queue.length > 0 && (
            <section aria-label="Needs attention" className="space-y-2">
              <h2 className="font-semibold">Needs attention</h2>
              {queue.map(({ userId, netCents }) => {
                const u = userById.get(userId);
                if (!u) return null;
                const youPay = netCents < 0;
                return (
                  <SettleCard
                    key={userId}
                    fromName={youPay ? "You" : u.name}
                    fromSeed={youPay ? me.email : u.email}
                    toName={youPay ? u.name : "You"}
                    toSeed={youPay ? u.email : me.email}
                    amountCents={Math.abs(netCents)}
                    currency={cur}
                    tone={youPay ? "owe" : "owed"}
                    action={
                      <Link href={`/friends/${userId}`}>
                        <Button variant={youPay ? "owe" : "secondary"}>{youPay ? "Settle up" : "View"}</Button>
                      </Link>
                    }
                  />
                );
              })}
            </section>
          )}

          <Card>
            <h2 className="mb-2 font-semibold">Balances</h2>
            {balanceRows.length === 0 ? (
              <p className="text-sm text-neutral-500">You&rsquo;re all settled up — nobody owes anyone right now.</p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {balanceRows.map(({ userId, netCents }) => {
                  const u = userById.get(userId);
                  if (!u) return null;
                  return (
                    <DivergingBalanceRow
                      key={userId}
                      name={u.name}
                      seed={u.email}
                      note={u.isPlaceholder ? "(invited)" : undefined}
                      valueCents={netCents}
                      maxAbsCents={maxAbs}
                      caption={netCents > 0 ? `owes you ${formatMoney(netCents, cur)}` : `you owe ${formatMoney(-netCents, cur)}`}
                      href={`/friends/${userId}`}
                    />
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}

      {isNewUser && (
        <Card className="border-brand/40 bg-brand-light p-6 text-center">
          <h2 className="mb-1 text-lg font-bold">Welcome to SplitMojo, {me.name.split(" ")[0]}!</h2>
          <p className="mx-auto mb-4 max-w-md text-sm text-neutral-600">You have no expenses yet. Add a friend by email or create a group for a trip or your home, then record your first shared expense.</p>
          <div className="flex justify-center gap-2">
            <Link href="/friends"><Button>Add your first friend</Button></Link>
            <Link href="/groups"><Button variant="secondary">Create a group</Button></Link>
          </div>
        </Card>
      )}


      <Card>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Your groups</h2>
          <Link href="/groups" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">View all</Link>
        </div>
        {groups.length === 0 ? (
          <p className="text-sm text-neutral-500">No groups yet. <Link href="/groups" className="font-semibold text-brand hover:underline">Create one</Link> for a trip, home or couple.</p>
        ) : (
          <div className="divide-y divide-neutral-100">
            {groups.map((g) => {
              const net = myNet(me.id, g.expenses.map((e) => expenseToCurrency(e, g.baseCurrency)), g.settlements);
              return (
                <Link key={g.id} href={`/groups/${g.id}`} className="flex min-h-11 items-center gap-3 py-2.5 hover:bg-neutral-50">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-light text-sm font-bold text-brand-dark">{g.name.slice(0, 1).toUpperCase()}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{g.name}</span>
                  <span className={net > 0 ? "shrink-0 font-semibold tabular-nums text-brand" : net < 0 ? "shrink-0 font-semibold tabular-nums text-owe" : "shrink-0 text-sm text-neutral-400"}>
                    {net === 0 ? "settled up" : net > 0 ? `you are owed ${formatMoney(net, g.baseCurrency)}` : `you owe ${formatMoney(-net, g.baseCurrency)}`}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </Card>

      {!isNewUser && (
        <ScanReceiptButton className="flex w-full flex-wrap items-center gap-3 rounded-2xl border border-brand/30 bg-brand-light/50 px-4 py-3 text-left text-sm transition duration-150 hover:bg-brand-light active:scale-[0.99]">
          <CameraIcon className="h-7 w-7 shrink-0 text-brand-dark" />
          <span className="min-w-0 flex-1"><strong>Scan a receipt:</strong> tap to snap the bill — SplitMojo reads the total and line items and starts the expense for you. Free OCR that runs in your browser — the photo never leaves your device for scanning.</span>
          <span className="shrink-0 font-semibold text-brand-dark">Scan →</span>
        </ScanReceiptButton>
      )}

      {!isNewUser && myShares.length > 0 && (
        <>
          <Card>
            <h2 className="mb-3 font-semibold">Your spending insights</h2>
            <div className="grid gap-6 md:grid-cols-2">
              <MonthlyBars data={myByMonth} title="Your share by month" />
              <DonutChart data={myByCategory} title="Your share by category" />
            </div>
          </Card>
          <Card>
            <h2 className="mb-1 font-semibold">Your largest expenses</h2>
            <p className="mb-2 text-sm text-neutral-500">Ranked by your share of each bill, in {cur}.</p>
            <div className="divide-y divide-neutral-100">
              {myLargest.map((s, i) => (
                <div key={s.id} className="flex min-h-11 items-center gap-1 py-2">
                  <Link href={s.href} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg hover:bg-neutral-50">
                    <span className="w-6 shrink-0 text-sm font-bold text-neutral-400">#{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{s.description}</span>
                      <span className="block text-xs text-neutral-500">{s.where} · {s.date.toISOString().slice(0, 10)}</span>
                    </span>
                    <span className="hidden shrink-0 text-sm text-neutral-500 sm:inline">your share</span>
                    <b className="shrink-0 tabular-nums">{formatMoney(s.cents, cur)}</b>
                  </Link>
                  <EditExpenseLink expenseId={s.id} />
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

    </div>
  );
}
