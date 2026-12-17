import Link from "next/link";
import { flashText } from "@/lib/flash";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { findFriendship, getMyGroups, publicUserSelect } from "@/lib/data";
import { netBetween } from "@/lib/balances";
import { renderActivity, userLabel, type LabelUser } from "@/lib/activity-render";
import { formatMoney } from "@/lib/format";
import { confirmSettlementForm, confirmVoidSettlementForm, rejectSettlementForm, rejectVoidSettlementForm, voidSettlementForm } from "../../actions";
import { Avatar } from "@/components/Avatar";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { convertCurrency } from "@/lib/currency";
import { Button, buttonClass, Card } from "@/components/ui/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CoinDisc } from "@/components/Coins";
import { ScanActionCluster } from "@/components/ScanActionCluster";
import { pairCoinFraction } from "@/lib/split-coin";
import { ledgerDotKind, withRunningBalance } from "@/lib/balance-viz";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { friendLegendSettlements } from "@/lib/friend-legend";
import { scopeBreakdown } from "@/lib/scopes";
export const dynamic = "force-dynamic";

export default async function FriendPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string }> }) {
  const me = await requireUser();
  const { id: friendId } = await params;
  const { notice } = await searchParams;
  // Parallel fetch (#157): every query below is scoped to me + this
  // pair, and the R3 gate is applied before anything renders, so
  // fetching concurrently leaks nothing on the 404 path. Serially this
  // page was friendship -> shared-check -> friend -> history -> groups
  // -> activity: six sequential round trips.
  const [friendship, shared, friend, expenses, settlements, myGroups, pairActivity] = await Promise.all([
    findFriendship(me.id, friendId).catch(() => null),
    prisma.expense.findFirst({
      where: { OR: [
        { paidById: me.id, splits: { some: { userId: friendId } } },
        { paidById: friendId, splits: { some: { userId: me.id } } },
      ] },
      select: { id: true },
    }).catch(() => null),
    prisma.user.findUnique({ where: { id: friendId }, select: publicUserSelect }),
    // History: expenses where one of us paid and both of us are involved,
    // plus settlements between us (friend-level and group-level alike).
    prisma.expense.findMany({
      where: {
        OR: [
          { paidById: me.id, splits: { some: { userId: friendId } } },
          { paidById: friendId, splits: { some: { userId: me.id } } },
          // Group expenses paid by a third person where we both have splits:
          { splits: { some: { userId: me.id } }, AND: { splits: { some: { userId: friendId } } } },
        ],
      },
      include: { splits: true, paidBy: { select: publicUserSelect }, group: { select: { id: true, name: true, baseCurrency: true } } },
      orderBy: { date: "desc" },
    }),
    prisma.settlement.findMany({
      where: { OR: [{ fromUserId: me.id, toUserId: friendId }, { fromUserId: friendId, toUserId: me.id }] },
      include: { group: { select: { id: true, name: true, baseCurrency: true } } },
      orderBy: { createdAt: "desc" },
    }),
    getMyGroups(me.id),
    // R7: friend-level activity (voids, restores, settlement events).
    prisma.activity.findMany({
      where: {
        groupId: null,
        OR: [
          { userId: me.id, subjectId: friendId },
          { userId: friendId, subjectId: me.id },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }).catch(() => []),
  ]);
  // R3 (amended Dec 2026): an ACCEPTED friendship opens this page. A
  // PENDING request opens it ONLY once the pair already shares an
  // expense — splitting with pending friends is allowed now, and the
  // expense itself already showed both parties each other's name, so
  // the page reveals nothing new. A bare pending request (no shared
  // expense yet) still 404s, so the URL can't be used as a lookup.
  if (!friendship || friendship.status === "BLOCKED") notFound();
  if (friendship.status === "PENDING" && !shared) notFound();
  if (!friend) notFound();
  const cur = me.defaultCurrency;
  // Settlement scopes (#125): the headline is outside-groups pairwise
  // plus each shared group's simplest-plan transfer with this friend.
  // The direct pairwise ledger below is history; group pool positions
  // live in the breakdown card so a settled group leaves no phantom
  // demand in the headline.
  const sharedGroups = myGroups.filter((g) =>
    g.members.some((m) => m.userId === friendId && m.status === "MEMBER"),
  );
  const breakdown = scopeBreakdown(
    me.id,
    friendId,
    expenses.filter((e) => !e.groupId).map((e) => expenseToCurrency(e, cur)),
    settlements.filter((x) => !x.groupId).map((x) => settlementToCurrency(x, cur)),
    sharedGroups.map((g) => ({
      id: g.id,
      name: g.name,
      expenses: g.expenses.map((e) => expenseToCurrency(e, cur)),
      settlements: g.settlements.map((x) => settlementToCurrency(x, cur)),
    })),
  );
  const net = breakdown.totalCents;
  const hasScopeBalance = breakdown.rows.some((row) => row.netCents !== 0);
  const pairLabelOf = (userId: string | null) =>
    userLabel(userId === me.id ? (me as LabelUser) : userId === friendId ? (friend as LabelUser) : undefined, me.id);
  // Running-balance ledger: each event's effect on my net (positive =
  // friend owes me more), in my currency, mirroring netBetween's rules —
  // voided expenses and unconfirmed settlements move nothing, and a
  // third-party-paid group expense doesn't move our pairwise balance.
  const expenseDelta = (e: (typeof expenses)[number]) => {
    if (e.voidedAt) return 0;
    if (e.paidById === me.id) {
      const theirShare = e.splits.find((x) => x.userId === friendId)?.amountOwedInCents ?? 0;
      return convertCurrency(theirShare, e.currency, cur);
    }
    if (e.paidById === friendId) {
      const myShare = e.splits.find((x) => x.userId === me.id)?.amountOwedInCents ?? 0;
      return -convertCurrency(myShare, e.currency, cur);
    }
    return 0;
  };
  const settlementDelta = (x: (typeof settlements)[number]) => {
    if (x.status !== "CONFIRMED" && x.status !== "VOID_REQUESTED") return 0;
    const amt = convertCurrency(x.amountInCents, x.currency, cur);
    return x.fromUserId === me.id ? amt : -amt;
  };
  const fullLedger = withRunningBalance([
    ...expenses.map((e) => ({ kind: "expense" as const, at: e.date, expense: e, deltaCents: expenseDelta(e) })),
    ...settlements.map((x) => ({ kind: "settlement" as const, at: x.createdAt, settlement: x, deltaCents: settlementDelta(x) })),
  ]);
  // Render the latest entries; running balances were computed over the
  // full history first, so every "balance after" shown stays exact.
  const LEDGER_RENDER_CAP = 150;
  const ledger = fullLedger.slice(0, LEDGER_RENDER_CAP);

  // Pair-coin coverage: gross expense amounts each side covered for the
  // other (settlements excluded — they repay coverage). The coin split
  // uses the dashboard convention on these two totals; the pill and
  // sentence carry the exact net.
  let coveredForThem = 0;
  let coveredForMe = 0;
  for (const e of expenses) {
    const delta = expenseDelta(e);
    if (delta > 0) coveredForThem += delta;
    else coveredForMe += -delta;
  }
  const pairFraction = pairCoinFraction(coveredForThem, coveredForMe, net);
  // Legend settlement term (ux-audit #73): gross, per direction,
  // converted per item like the headline net, counting only
  // settlements that move the balance — so the legend arithmetic
  // (covered difference + paid - received) equals the headline.
  const legendSettlements = friendLegendSettlements(
    settlements.map((x) => ({
      fromMe: x.fromUserId === me.id,
      amountCents: convertCurrency(x.amountInCents, x.currency, cur),
      status: x.status,
    })),
  );
  const legendSettlementText = [
    legendSettlements.receivedCents > 0 ? `${formatMoney(legendSettlements.receivedCents, cur)} ${friend.name} paid you in settlements.` : "",
    legendSettlements.paidCents > 0 ? `${formatMoney(legendSettlements.paidCents, cur)} you paid ${friend.name} in settlements.` : "",
  ].filter(Boolean).join(" ");
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // Ledger grouped by month, newest first.
  const ledgerGroups: { label: string; items: typeof ledger }[] = [];
  for (const h of ledger) {
    const label = `${MONTH_NAMES[h.at.getUTCMonth()]} ${h.at.getUTCFullYear()}`;
    const last = ledgerGroups[ledgerGroups.length - 1];
    if (last?.label === label) last.items.push(h);
    else ledgerGroups.push({ label, items: [h] });
  }
  // Right-hand ledger column: this event's effect, then the balance after it.
  const effectColumn = (deltaCents: number, balanceAfterCents: number) => (
    // Fixed width, flush right, last element on every row (ux-audit
    // #97): expense rows used to append Edit/Receipt after this column
    // while settlement rows did not, so amounts never formed a column.
    // Mobile width cap (ux-audit #70): uncapped, this shrink-0 column
    // sized itself to "<long name> owes you" and starved the
    // description to one character per line. Amounts stay unbreakable;
    // the direction line shortens on mobile (full name for screen
    // readers and at md+, where there is room).
    <div className="w-32 shrink-0 text-right md:w-40">
      <div className={deltaCents > 0 ? "whitespace-nowrap text-[15px] font-semibold leading-5 tabular-nums text-brand" : deltaCents < 0 ? "whitespace-nowrap text-[15px] font-semibold leading-5 tabular-nums text-owe" : "whitespace-nowrap text-[13px] leading-5 tabular-nums text-neutral-400"}>
        {deltaCents > 0 ? `+${formatMoney(deltaCents, cur)}` : deltaCents < 0 ? `−${formatMoney(-deltaCents, cur)}` : "no effect"}
        <span className="sr-only">, balance after: </span>
      </div>
      <div className="whitespace-nowrap text-[13px] leading-5 tabular-nums text-neutral-500">
        balance{" "}
        <span className={balanceAfterCents > 0 ? "font-semibold text-brand" : balanceAfterCents < 0 ? "font-semibold text-owe" : "font-semibold text-neutral-400"}>
          {balanceAfterCents === 0 ? formatMoney(0, cur) : formatMoney(Math.abs(balanceAfterCents), cur)}
        </span>
      </div>
      <div className="whitespace-nowrap text-xs leading-4 text-neutral-400">
        {balanceAfterCents === 0 ? (
          "settled up"
        ) : (
          <>
            <span aria-hidden="true" className="md:hidden">{balanceAfterCents > 0 ? "owes you" : "you owe"}</span>
            <span className="sr-only md:not-sr-only">{balanceAfterCents > 0 ? `${friend.name} owes you` : `you owe ${friend.name}`}</span>
          </>
        )}
      </div>
    </div>
  );
  const timelineDot = (kind: "expense" | "settlement", deltaCents: number) => {
    const dot = ledgerDotKind(kind, deltaCents);
    return (
      <span className="relative z-10 flex w-6 shrink-0 justify-center pt-1.5" aria-hidden="true">
        <span className={dot === "owed-more" ? "h-2.5 w-2.5 rounded-full bg-brand ring-4 ring-white" : dot === "owe-more" ? "h-2.5 w-2.5 rounded-full bg-owe ring-4 ring-white" : "h-2.5 w-2.5 rounded-full bg-neutral-300 ring-4 ring-white"} />
      </span>
    );
  };

  return (
    <div className={net < 0 ? "mx-auto max-w-[60rem] space-y-5 pb-20 md:pb-0" : "mx-auto max-w-[60rem] space-y-5"}>
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={friend.name} seed={friend.email} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-2xl font-bold">{friend.name}</h1>
          <div className="truncate text-sm text-neutral-500">{friend.email}{friend.isPlaceholder ? " · invited, not signed up yet" : ""}</div>
        </div>
      </div>
      {flashText(notice, "notice") && <div className="rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(notice, "notice")}</div>}

      <Card className="px-4 py-4 sm:px-5">
        <div className="flex flex-col items-center gap-4 text-center md:flex-row md:text-left">
          <CoinDisc
            fraction={pairFraction}
            size={144}
            ariaLabel={
              net === 0
                ? `Settled up with ${friend.name}: no outstanding balance. ${legendSettlementText}`
                : net > 0
                  ? `${friend.name} owes you ${formatMoney(net, cur)}. Teal is what you covered for ${friend.name}, orange is what ${friend.name} covered for you. ${legendSettlementText}`
                  : `You owe ${friend.name} ${formatMoney(-net, cur)}. Teal is what you covered for ${friend.name}, orange is what ${friend.name} covered for you. ${legendSettlementText}`
            }
          >
            <div className="rounded-full border border-neutral-200 bg-white px-3.5 py-1 shadow-md">
              {net === 0 ? (
                <span className="text-[15px] font-bold text-ink">All settled</span>
              ) : (
                <>
                  {/* Direction only (ux-audit #74): a long name truncated
                      here and cut off "owes you" entirely. The full name
                      is in the headline and the coin aria-label. */}
                  <span className="block whitespace-nowrap text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                    {net > 0 ? "Owes you" : "You owe"}
                  </span>
                  <span className={`block text-[15px] font-bold leading-tight tabular-nums ${net > 0 ? "text-brand" : "text-owe"}`}>
                    {net > 0 ? "+" : "−"}{formatMoney(Math.abs(net), cur)}
                  </span>
                </>
              )}
            </div>
          </CoinDisc>
          <div className="min-w-0 flex-1">
            {net === 0 ? (
              <>
                <div className="break-words text-2xl font-semibold leading-snug tracking-tight text-ink">
                  {hasScopeBalance ? `Scopes with ${friend.name} offset each other` : `You’re settled up with ${friend.name}`}
                </div>
                <p className="mt-1 text-sm text-neutral-500">
                  {hasScopeBalance
                    ? "The overall is zero, but individual scopes below are not settled yet."
                    : "No outstanding balance in any scope."}
                </p>
              </>
            ) : (
              <>
                <div className="break-words text-2xl font-semibold leading-snug tracking-tight text-ink">
                  {net > 0 ? `${friend.name} owes you ` : `You owe ${friend.name} `}
                  <span className={`whitespace-nowrap tabular-nums ${net > 0 ? "text-brand" : "text-owe"}`}>{formatMoney(Math.abs(net), cur)}</span>
                </div>
                <p className="mt-1 text-[13px] leading-5 text-neutral-400">Across every scope below — outside groups and each shared group. The timeline shows the direct ledger entry by entry.</p>
              </>
            )}
            {(coveredForThem > 0 || coveredForMe > 0 || legendSettlements.receivedCents > 0 || legendSettlements.paidCents > 0) && (
              // Atomic entries (ux-audit #74): amount never splits from
              // its currency, entries stack left-aligned on mobile with
              // no orphan separator, inline again at md+. Settlement
              // entries are neutral ink — neither owed nor owe (#73).
              <p className="mx-auto mt-3 flex w-fit max-w-full flex-col items-start gap-x-3 gap-y-1 text-left text-sm md:mx-0 md:w-auto md:flex-row md:flex-wrap md:items-center">
                <span className="inline-flex max-w-full items-start gap-1.5">
                  <span aria-hidden="true" className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-brand" />
                  <span className="whitespace-nowrap font-semibold tabular-nums text-brand">{formatMoney(coveredForThem, cur)}</span>
                  <span className="min-w-0 break-words text-neutral-500">you covered for {friend.name}</span>
                </span>
                <span className="inline-flex max-w-full items-start gap-1.5">
                  <span aria-hidden="true" className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-owe" />
                  <span className="whitespace-nowrap font-semibold tabular-nums text-owe">{formatMoney(coveredForMe, cur)}</span>
                  <span className="min-w-0 break-words text-neutral-500">{friend.name} covered for you</span>
                </span>
                {legendSettlements.receivedCents > 0 && (
                  <>
                    <span className="inline-flex max-w-full items-start gap-1.5">
                      <span aria-hidden="true" className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-neutral-400" />
                      <span className="whitespace-nowrap font-semibold tabular-nums text-neutral-700">{formatMoney(legendSettlements.receivedCents, cur)}</span>
                      <span className="min-w-0 break-words text-neutral-500">{friend.name} paid you in settlements</span>
                    </span>
                  </>
                )}
                {legendSettlements.paidCents > 0 && (
                  <>
                    <span className="inline-flex max-w-full items-start gap-1.5">
                      <span aria-hidden="true" className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full bg-neutral-400" />
                      <span className="whitespace-nowrap font-semibold tabular-nums text-neutral-700">{formatMoney(legendSettlements.paidCents, cur)}</span>
                      <span className="min-w-0 break-words text-neutral-500">you paid {friend.name} in settlements</span>
                    </span>
                  </>
                )}
              </p>
            )}
            {(net !== 0 || hasScopeBalance) && (
              <div className="mt-4 hidden md:block">
                <Link href={`/settle?person=${friend.id}&back=/friends/${friend.id}`} className={buttonClass("primary", "min-h-12 px-6 text-base md:min-h-12")}>
                  {net < 0 ? `Pay ${friend.name} ${formatMoney(Math.abs(net), cur)}` : "Settle up"}
                </Link>
              </div>
            )}
            {(net > 0 || (net === 0 && hasScopeBalance)) && (
              <Link href={`/settle?person=${friend.id}&back=/friends/${friend.id}`} className={buttonClass("primary", "mt-4 flex min-h-12 w-full text-base md:hidden")}>
                Settle up
              </Link>
            )}
          </div>
        </div>
      </Card>

      {breakdown.rows.length > 1 && (
        <section aria-label="Balance by scope" className="rounded-2xl bg-white px-5 py-4">
          <h2 className="mb-1 text-lg font-semibold">Balance by scope</h2>
          <p className="mb-2 text-sm text-neutral-500">
            Each scope settles on its own. Group rows are the simplest-plan amount between you two in that group.
          </p>
          <div className="divide-y divide-neutral-100">
            {breakdown.rows.map((row) => {
              const inner = (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink">{row.label}</span>
                    <span className="block text-[13px] leading-5 text-neutral-500">
                      {row.groupAllSettled
                        ? `All settled in this group${row.netCents === 0 ? "" : ""}.`
                        : row.netCents > 0
                          ? `${friend.name} owes you in this scope.`
                          : row.netCents < 0
                            ? `You owe ${friend.name} in this scope.`
                            : row.groupId
                              ? `No plan payment between you two here. You: ${formatMoney(Math.abs(row.myGroupNetCents ?? 0), cur)} ${(row.myGroupNetCents ?? 0) > 0 ? "owed to you" : (row.myGroupNetCents ?? 0) < 0 ? "you owe" : "settled"} in the group pool.`
                              : "Settled in this scope."}
                    </span>
                  </span>
                  <span className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${row.netCents > 0 ? "text-brand" : row.netCents < 0 ? "text-owe" : "text-neutral-400"}`}>
                    {row.netCents === 0 ? "settled" : formatMoney(Math.abs(row.netCents), cur)}
                  </span>
                </>
              );
              return row.groupId ? (
                <Link key={row.key} href={`/groups/${row.groupId}?tab=balances`} className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-neutral-50">
                  {inner}
                </Link>
              ) : (
                <div key={row.key} className="flex min-h-11 items-center gap-3 px-2 py-2">{inner}</div>
              );
            })}
          </div>
        </section>
      )}

      <ScanActionCluster
        scanSublabel={`Split with ${friend.name}`}
        scanAriaLabel={`Scan a receipt to split with ${friend.name}`}
        scanDestination={`/expenses/new?scan=1&friend=${friend.id}`}
        addSublabel={`Split with ${friend.name}`}
        addAriaLabel={`Add an expense split with ${friend.name}`}
        addHref={`/expenses/new?friend=${friend.id}`}
      />

      {net < 0 && (
        <div className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-30 border-t border-neutral-200 bg-white/95 px-4 py-3 backdrop-blur md:hidden">
          <Link href={`/settle?person=${friend.id}&back=/friends/${friend.id}`} className={buttonClass("primary", "mx-auto flex min-h-12 w-full max-w-xl text-base")}>
            Pay {friend.name} {formatMoney(Math.abs(net), cur)}
          </Link>
        </div>
      )}

      <div className="space-y-4">
        {ledger.length > 0 && <h2 className="px-1 text-lg font-semibold">History</h2>}
        {ledger.length === 0 && <Card className="p-6 text-center text-sm text-neutral-500">No expenses with {friend.name} yet. <Link href={`/expenses/new?friend=${friend.id}`} className="font-semibold text-brand hover:underline">Add the first one</Link>.</Card>}
        {fullLedger.length > ledger.length && (
          <p className="px-1 text-[13px] text-neutral-500">
            Showing the latest {ledger.length} of {fullLedger.length} entries. Running balances include the older history.
          </p>
        )}
        {ledgerGroups.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <h3 className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">{g.label}</h3>
            <div className="relative divide-y divide-neutral-100 rounded-2xl bg-white px-4">
            <span aria-hidden="true" className="absolute bottom-5 left-[27px] top-5 w-px bg-neutral-200" />
            {g.items.map((h) => h.kind === "expense" ? (
          <article key={`e-${h.expense.id}`} className="relative flex min-h-[52px] items-start gap-2.5 py-2.5 md:min-h-12">
            {timelineDot("expense", h.deltaCents)}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 break-words text-[15px] font-medium leading-snug md:text-base">{h.expense.description}</span>
                {h.expense.group ? <span className="max-w-36 truncate rounded bg-brand-light px-1.5 py-0.5 text-xs font-medium text-brand-dark md:max-w-none">{h.expense.group.name}</span> : null}
                {h.expense.voidedAt ? <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span> : null}
              </div>
              <div className="text-[13px] leading-5 text-neutral-500">{h.expense.date.toISOString().slice(0, 10)} · {h.expense.paidById === me.id ? "You" : h.expense.paidBy.name} paid <span className="whitespace-nowrap">{formatMoney(h.expense.amountInCents, h.expense.currency)}</span>{h.expense.receiptId ? " · receipt attached" : ""}{h.expense.voidedAt ? ` · voided by ${h.expense.voidedById === me.id ? "you" : h.expense.voidedById === friend.id ? friend.name : "a participant"} on ${h.expense.voidedAt.toISOString().slice(0, 10)} — no longer counts` : ""}</div>
              {(!h.expense.voidedAt || h.expense.receiptId) && (
                <div className="-ml-2 mt-0.5 flex items-center gap-1">
                  {!h.expense.voidedAt && <EditExpenseLink expenseId={h.expense.id} />}
                  {h.expense.receiptId && <Link className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand hover:underline md:min-h-9" href={`/receipts/${h.expense.id}`}>Receipt</Link>}
                </div>
              )}
            </div>
            {effectColumn(h.deltaCents, h.balanceAfterCents)}
          </article>
        ) : (
          <article key={`s-${h.settlement.id}`} className="relative flex min-h-[52px] items-start gap-2.5 py-2.5 md:min-h-12">
            {timelineDot("settlement", h.deltaCents)}
            <div className="min-w-0 flex-1">
              {/* flex-wrap: the status badge drops below the title on
                  narrow screens instead of overlapping the effect
                  column (verifier spot-check finding). */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-medium leading-snug md:text-base">
                Settlement
                <span className="max-w-36 truncate rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-medium text-neutral-600 md:max-w-none">
                  {h.settlement.group ? `In ${h.settlement.group.name}` : "Outside groups"}
                </span>
                {h.settlement.status === "PENDING" && <span className="whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">Pending confirmation</span>}
                {h.settlement.status === "VOIDED" && <span className="whitespace-nowrap rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span>}
                {h.settlement.status === "VOID_REQUESTED" && <span className="whitespace-nowrap rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700">Void requested</span>}
              </div>
              {/* Amount in the subtitle for every status (ux-audit #71):
                  Confirm/Reject/Cancel/void must never be blind. Original
                  currency, like expense rows — the effect column already
                  shows the converted balance impact. */}
              <div className="text-[13px] leading-5 text-neutral-500">{h.settlement.createdAt.toISOString().slice(0, 10)} · {h.settlement.fromUserId === me.id ? "You" : friend.name} paid {h.settlement.toUserId === me.id ? "you" : friend.name} <span className="whitespace-nowrap font-semibold tabular-nums text-neutral-700">{formatMoney(h.settlement.amountInCents, h.settlement.currency)}</span>{h.settlement.paidCurrency && h.settlement.paidAmountInCents !== null ? ` · paid ${formatMoney(h.settlement.paidAmountInCents, h.settlement.paidCurrency)}${h.settlement.rateSource ? ` (${h.settlement.rateSource}${h.settlement.rateDate ? `, ${h.settlement.rateDate}` : ""})` : ""}` : ""}{h.settlement.status === "PENDING" ? " · doesn't count until confirmed" : ""}</div>
              {h.settlement.status === "PENDING" && h.settlement.recordedById !== me.id && (
                <div className="mt-1.5 flex gap-2">
                  <form action={confirmSettlementForm}>
                    <input type="hidden" name="settlementId" value={h.settlement.id} />
                    <input type="hidden" name="back" value={`/friends/${friendId}`} />
                    <Button type="submit" className="px-2.5 py-1 text-xs">Confirm</Button>
                  </form>
                  <form action={rejectSettlementForm}>
                    <input type="hidden" name="settlementId" value={h.settlement.id} />
                    <input type="hidden" name="back" value={`/friends/${friendId}`} />
                    <ConfirmButton variant="secondary" className="px-2.5 py-1 text-xs" confirmMessage={`Reject this payment? ${h.settlement.fromUserId === me.id ? "You" : friend.name} paid ${h.settlement.toUserId === me.id ? "you" : friend.name} ${formatMoney(h.settlement.amountInCents, h.settlement.currency)}. It won't count toward balances, this can't be undone, and they'd need to record it again.`}>Reject</ConfirmButton>
                  </form>
                </div>
              )}
              {h.settlement.status === "PENDING" && h.settlement.recordedById === me.id && (
                <form action={voidSettlementForm} className="mt-1.5">
                  <input type="hidden" name="settlementId" value={h.settlement.id} />
                  <input type="hidden" name="back" value={`/friends/${friendId}`} />
                  <ConfirmButton variant="ghost" className="px-2.5 py-1 text-xs text-neutral-600 hover:text-red-600" confirmMessage={`Cancel this entry? ${h.settlement.fromUserId === me.id ? "You" : friend.name} paid ${h.settlement.toUserId === me.id ? "you" : friend.name} ${formatMoney(h.settlement.amountInCents, h.settlement.currency)}. It won't count toward balances, this can't be undone, and you'd need to record it again.`}>Cancel entry</ConfirmButton>
                </form>
              )}
              {h.settlement.status === "CONFIRMED" && (
                <form action={voidSettlementForm} className="mt-1.5">
                  <input type="hidden" name="settlementId" value={h.settlement.id} />
                  <input type="hidden" name="back" value={`/friends/${friendId}`} />
                  <Button type="submit" variant="ghost" className="px-2.5 py-1 text-xs text-neutral-600 hover:text-red-600">Request void</Button>
                </form>
              )}
              {h.settlement.status === "VOID_REQUESTED" && h.settlement.voidRequestedById !== me.id && (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-[13px] leading-5 text-neutral-500">{friend.name} asked to void this settlement. It keeps counting unless you agree.</span>
                  <form action={confirmVoidSettlementForm}>
                    <input type="hidden" name="settlementId" value={h.settlement.id} />
                    <input type="hidden" name="back" value={`/friends/${friendId}`} />
                    <Button type="submit" className="px-2.5 py-1 text-xs">Agree to void</Button>
                  </form>
                  <form action={rejectVoidSettlementForm}>
                    <input type="hidden" name="settlementId" value={h.settlement.id} />
                    <input type="hidden" name="back" value={`/friends/${friendId}`} />
                    <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">Keep it</Button>
                  </form>
                </div>
              )}
              {h.settlement.status === "VOID_REQUESTED" && h.settlement.voidRequestedById === me.id && (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-[13px] leading-5 text-neutral-500">You asked to void this — it keeps counting until {friend.name} agrees.</span>
                  <form action={rejectVoidSettlementForm}>
                    <input type="hidden" name="settlementId" value={h.settlement.id} />
                    <input type="hidden" name="back" value={`/friends/${friendId}`} />
                    <Button type="submit" variant="ghost" className="px-2.5 py-1 text-xs text-neutral-600">Withdraw request</Button>
                  </form>
                </div>
              )}
            </div>
            {effectColumn(h.deltaCents, h.balanceAfterCents)}
          </article>
            ))}
            </div>
          </section>
        ))}
      </div>

      {pairActivity.length > 0 && (
        <section aria-label="Activity" className="rounded-2xl bg-white px-5 py-5">
          <h2 className="mb-1 text-lg font-semibold">Activity</h2>
          <div className="divide-y divide-neutral-100">
            {pairActivity.map((a) => (
              <div key={a.id} className="flex min-h-[52px] flex-col justify-center py-2 md:min-h-12">
                <span className="text-sm text-ink">{renderActivity(a, pairLabelOf)}</span>
                <span className="text-[13px] tabular-nums text-neutral-400">{a.createdAt.toISOString().slice(0, 16).replace("T", " ")}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
