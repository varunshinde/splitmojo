import { notFound } from "next/navigation";
import { flashText } from "@/lib/flash";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getFriends, getMyGroup } from "@/lib/data";
import { prisma } from "@/lib/db";
import { renderActivity, userLabel, type LabelUser } from "@/lib/activity-render";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { groupSettlePlan } from "@/lib/scopes";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { convertCurrency } from "@/lib/currency";
import { hasProAccess } from "@/lib/pro";
import { acceptGroupInviteForm, blockUserForm, confirmSettlementForm, confirmVoidSettlementForm, declineGroupInviteForm, deleteExpenseForm, grantTripPassForm, leaveGroupForm, rejectSettlementForm, rejectVoidSettlementForm, restoreExpenseForm, voidSettlementForm } from "../../actions";
import { GroupSpending } from "@/components/Charts";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { GroupExpenseForm } from "@/components/GroupExpenseForm";
import { InviteMembersForm } from "@/components/GroupInviteForms";
import { Avatar } from "@/components/Avatar";
import { Button, buttonClass, Card } from "@/components/ui/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { BalanceRow, SettleRow } from "@/components/BalanceViz";
import { CoinCenterPill, CoinDisc, MiniCoin } from "@/components/Coins";
import { ScanActionCluster } from "@/components/ScanActionCluster";
import { LocalDate, LocalDateTime } from "@/components/LocalDate";
import { getViewerCalendarNow } from "@/lib/viewer-time-server";
import { coinFraction } from "@/lib/split-coin";
import { groupCoinSubline } from "@/lib/group-subline";
import { parseGroupTab, trimLeadingZeroMonths } from "@/lib/group-page";
import { cookies } from "next/headers";
import { GROUP_INVITE_ECHO_COOKIE, parseAuthFormEcho } from "@/lib/auth-form-echo";
export const dynamic = "force-dynamic";

export default async function GroupPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; view?: string; notice?: string; error?: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const tab = parseGroupTab(sp.tab);
  // Membership-scoped fetch: a non-member gets a 404, never the group's data.
  // Parallel (#157): invite-friend list does not depend on the group
  // row; fetching it serially at the end added a full round trip.
  const [group, myFriends] = await Promise.all([
    getMyGroup(me.id, id).catch(() => null),
    getFriends(me.id).catch(() => []),
  ]);
  if (!group) notFound();
  // #323: typed invite email survives an invite error (echo cookie).
  const inviteEmailEcho = sp.error ? parseAuthFormEcho((await cookies()).get(GROUP_INVITE_ECHO_COOKIE)?.value).email : "";

  // R1: activity text is rendered from user ids against CURRENT rows, so
  // renames and deletions ("Deleted user") show correctly with no stored
  // names. People who left the group are looked up too.
  const activityUserIds = new Set<string>();
  for (const a of group.activities) {
    if (a.userId) activityUserIds.add(a.userId);
    if (a.subjectId) activityUserIds.add(a.subjectId);
    const d = a.data as { fromUserId?: unknown } | null;
    if (d && typeof d.fromUserId === "string") activityUserIds.add(d.fromUserId);
  }
  const memberUserById = new Map<string, LabelUser>(group.members.map((m) => [m.userId, m.user as LabelUser]));
  const missingIds = [...activityUserIds].filter((u) => !memberUserById.has(u));
  const extraUsers = missingIds.length
    ? await prisma.user.findMany({ where: { id: { in: missingIds } }, select: { id: true, name: true, email: true, isPlaceholder: true } })
    : [];
  const labelUserById = new Map<string, LabelUser>([...memberUserById, ...extraUsers.map((u): [string, LabelUser] => [u.id, u])]);
  const activityLabelOf = (userId: string | null) => userLabel(userId ? labelUserById.get(userId) : undefined, me.id);

  // N2: an invited (not yet accepted) user sees ONLY the invitation —
  // no expenses, balances, member list or activity until they accept.
  const myMembership = group.members.find((m) => m.userId === me.id);
  if (myMembership?.status === "INVITED") {
    const inviter = myMembership.invitedById ? group.members.find((m) => m.userId === myMembership.invitedById)?.user : null;
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <h1 className="text-2xl font-bold">Group invitation</h1>
        <Card>
          <p className="text-sm text-neutral-600">
            {inviter ? <><strong>{inviter.name}</strong> invited you</> : "You were invited"} to join <strong>{group.name}</strong>.
            If you accept, you become a member and can split expenses in this group from then on. Nothing is charged to you before you accept.
          </p>
          <div className="mt-4 flex gap-2">
            <form action={acceptGroupInviteForm}>
              <input type="hidden" name="groupId" value={id} />
              <Button type="submit">Accept invitation</Button>
            </form>
            <form action={declineGroupInviteForm}>
              <input type="hidden" name="groupId" value={id} />
              <Button type="submit" variant="secondary">Decline</Button>
            </form>
            {myMembership.invitedById && (
              <form action={blockUserForm}>
                <input type="hidden" name="friendId" value={myMembership.invitedById} />
                <ConfirmButton variant="ghost" className="text-red-700" confirmMessage={`Block ${inviter ? inviter.name : "the inviter"}? They won't be able to send you friend requests or add you to groups. You can unblock them later from the Friends page.`}>Block inviter</ConfirmButton>
              </form>
            )}
          </div>
        </Card>
      </div>
    );
  }

  // Group scope (#125): pool nets from this group's expenses and
  // confirmed settlements only, converted into the base currency —
  // a EUR expense in a USD group must not count as USD. Pending
  // settlements move nothing until the other party confirms (N3);
  // VOID_REQUESTED still counts until the other party agrees (R6).
  const { nets: balances, plan: debts } = groupSettlePlan(
    group.expenses.map((e) => expenseToCurrency(e, group.baseCurrency)),
    group.settlements.map((s) => settlementToCurrency(s, group.baseCurrency)),
  );
  const nameOf = (uid: string) => group.members.find((m) => m.userId === uid)?.user.name ?? "Former member";
  const seedOf = (uid: string) => group.members.find((m) => m.userId === uid)?.user.email;
  const myBalance = balances.get(me.id) ?? 0;
  // Member net positions: every current member (plus anyone with a
  // lingering balance), creditors first; settled members collapse into
  // one muted line.
  const memberBalanceRows = [
    ...group.members.filter((m) => m.status === "MEMBER").map((m) => m.userId),
    ...[...balances.keys()].filter((uid) => !group.members.some((m) => m.userId === uid)),
  ].map((uid) => ({ uid, value: balances.get(uid) ?? 0 }));
  const activeBalanceRows = memberBalanceRows.filter((r) => r.value !== 0).sort((a, b) => b.value - a.value);
  const settledMembers = memberBalanceRows.filter((r) => r.value === 0);
  const settleAction = (d: { from: string; to: string; amountInCents: number }, back: string) =>
    d.from === me.id || d.to === me.id ? (
      <Link
        href={`/settle?person=${d.from === me.id ? d.to : d.from}&group=${id}&amountCents=${d.amountInCents}&youPay=${d.from === me.id ? "1" : "0"}&back=${encodeURIComponent(back)}`}
        className={buttonClass()}
      >
        Record payment
      </Link>
    ) : undefined;

  // Group coin: dashboard convention within this group — teal is what
  // the settle plan pays you, orange is what it has you pay. Paid/share
  // line is gross expense coverage in the base currency.
  const owedToMeInGroup = debts.filter((d) => d.to === me.id).reduce((sum, d) => sum + d.amountInCents, 0);
  const iOweInGroup = debts.filter((d) => d.from === me.id).reduce((sum, d) => sum + d.amountInCents, 0);
  let paidByMeInGroup = 0;
  let myShareInGroup = 0;
  for (const e of group.expenses) {
    if (e.voidedAt) continue;
    if (e.paidById === me.id) paidByMeInGroup += convertCurrency(e.amountInCents, e.currency, group.baseCurrency);
    const mine = e.splits.find((x) => x.userId === me.id);
    if (mine) myShareInGroup += convertCurrency(mine.amountOwedInCents, e.currency, group.baseCurrency);
  }
  // Confirmed settlements involving me, for the coin-card subline: the
  // headline balance includes them, so the paid/share line must too.
  let settlementsReceivedInGroup = 0;
  let settlementsPaidInGroup = 0;
  for (const s of group.settlements) {
    if (s.status !== "CONFIRMED" && s.status !== "VOID_REQUESTED") continue;
    if (s.toUserId === me.id) settlementsReceivedInGroup += convertCurrency(s.amountInCents, s.currency, group.baseCurrency);
    if (s.fromUserId === me.id) settlementsPaidInGroup += convertCurrency(s.amountInCents, s.currency, group.baseCurrency);
  }
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const byMonthMap = new Map<string, number>();
  const byCatMap = new Map<string, number>();
  // #325: aggregate payers by user id, not display name — same-named
  // members must not merge, and the viewer reads "You" like the rows.
  const byPayerMap = new Map<string, { name: string; cents: number }>();
  for (const e of group.expenses) {
    if (e.voidedAt) continue;
    const base = convertCurrency(e.amountInCents, e.currency, group.baseCurrency);
    const monthKey = e.date.toISOString().slice(0, 7);
    byMonthMap.set(monthKey, (byMonthMap.get(monthKey) ?? 0) + base);
    byCatMap.set(e.category, (byCatMap.get(e.category) ?? 0) + base);
    const payer = byPayerMap.get(e.paidById) ?? { name: e.paidById === me.id ? "You" : e.paidBy.name, cents: 0 };
    payer.cents += base;
    byPayerMap.set(e.paidById, payer);
  }
  const ranked = (map: Map<string, number>) => {
    const total = [...map.values()].reduce((sum, cents) => sum + cents, 0);
    return [...map.entries()]
      .map(([name, cents]) => ({ name, cents, percent: total > 0 ? Math.round((cents / total) * 100) : 0 }))
      .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  };
  // #146: month coins end at the viewer's local current month.
  const calendarNow = await getViewerCalendarNow();
  const currentMonthIndex = calendarNow.getUTCFullYear() * 12 + calendarNow.getUTCMonth();
  const byMonthWindow = Array.from({ length: 6 }, (_, offset) => {
    const index = currentMonthIndex - 5 + offset;
    const year = Math.floor(index / 12);
    const month = index % 12;
    const key = `${year}-${String(month + 1).padStart(2, "0")}`;
    return {
      key,
      label: `${MONTH_NAMES[month]} ${year}`,
      shortLabel: MONTH_NAMES[month],
      cents: byMonthMap.get(key) ?? 0,
      isCurrent: index === currentMonthIndex,
    };
  });
  const byMonth = trimLeadingZeroMonths(byMonthWindow);
  const byCategory = ranked(byCatMap);
  const payerTotal = [...byPayerMap.values()].reduce((sum, p) => sum + p.cents, 0);
  const byPayer = [...byPayerMap.entries()]
    .map(([id, p]) => ({ id, name: p.name, cents: p.cents, percent: payerTotal > 0 ? Math.round((p.cents / payerTotal) * 100) : 0 }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const largestExpenses = group.expenses
    .filter((e) => !e.voidedAt)
    .map((e) => ({ e, base: convertCurrency(e.amountInCents, e.currency, group.baseCurrency) }))
    .sort((a, b) => b.base - a.base)
    .slice(0, 5);
  const memberIds = new Set(group.members.map((m) => m.userId));
  const inviteFriends = myFriends
    .filter((friend) => !memberIds.has(friend.id))
    .map((friend) => ({ id: friend.id, name: friend.name, email: friend.email, isPlaceholder: friend.isPlaceholder }));
  const tabs = [
    { key: "balances", label: "Balances" },
    { key: "expenses", label: "Expenses" },
    { key: "members", label: "Members" },
    { key: "activity", label: "Activity" },
  ];
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-light text-xl font-bold text-brand-dark">{group.name.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1 basis-56">
          <h1 title={group.name} className="line-clamp-2 break-words text-2xl font-bold md:line-clamp-none">{group.name}</h1>
          <p className={myBalance > 0 ? "mt-0.5 text-base font-semibold tabular-nums text-brand" : myBalance < 0 ? "mt-0.5 text-base font-semibold tabular-nums text-owe" : "mt-0.5 text-base text-neutral-500"}>
            {myBalance === 0
              ? "You’re settled up in this group"
              : myBalance > 0
                ? `You’re owed ${formatMoney(myBalance, group.baseCurrency)} in this group`
                : `You owe ${formatMoney(-myBalance, group.baseCurrency)} in this group`}
          </p>
          <p className="text-[13px] text-neutral-400">Base currency {group.baseCurrency}</p>
        </div>
      </div>
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      <nav aria-label="Group sections" className="grid grid-cols-4 rounded-xl bg-neutral-200/70 p-1 sm:inline-grid sm:min-w-[28rem]">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/groups/${id}?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-2 text-sm font-semibold transition-[background-color,color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:min-h-10 ${tab === t.key ? "bg-raised text-ink shadow-sm" : "text-neutral-600 hover:text-ink"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "expenses" && (
        <div className="space-y-8">
          <section aria-label="Group expenses">
            <h2 className="mb-1 text-lg font-semibold">Expenses</h2>
            {group.expenses.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">No expenses yet. Add the first one below.</p>
            ) : (
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-4">
                {group.expenses.map((e) => (
                  <article key={e.id} className="py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="min-w-0 break-words text-base font-medium">
                        {e.description}
                        {e.voidedAt && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span>}
                      </h3>
                      <span className={e.voidedAt ? "shrink-0 text-base font-semibold tabular-nums text-neutral-400 line-through" : "shrink-0 text-base font-semibold tabular-nums"}>
                        {formatMoneySymbol(e.amountInCents, e.currency)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[13px] leading-5 text-neutral-500">
                      {e.category} · Paid by {e.paidById === me.id ? "You" : e.paidBy.name} · {e.date.toISOString().slice(0, 10)}
                    </p>
                    <p className="text-[13px] leading-5 text-neutral-400">
                      Split: {e.splits.map((split) => `${split.userId === me.id ? "You" : nameOf(split.userId)} ${formatMoney(split.amountOwedInCents, e.currency)}`).join(" · ")}
                      {e.voidedAt ? <> · voided by {e.voidedById ? nameOf(e.voidedById) : "a participant"} on <LocalDate iso={e.voidedAt.toISOString()} /></> : ""}
                    </p>
                    {e.notes && <p className="mt-1 text-sm text-neutral-500">{e.notes}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 text-sm">
                      {e.receiptId && <Link className="inline-flex min-h-11 items-center font-medium text-brand hover:underline md:min-h-0 md:py-1" href={`/receipts/${e.id}`}>Receipt / itemize</Link>}
                      {!e.voidedAt && <EditExpenseLink expenseId={e.id} label={`${e.description}, ${formatMoney(e.amountInCents, e.currency)}`} />}
                      {!e.voidedAt ? (
                        <form action={deleteExpenseForm}>
                          <input type="hidden" name="expenseId" value={e.id} />
                          <ConfirmButton variant="ghost" className="min-h-11 px-0 font-medium text-red-700 hover:underline md:min-h-0 md:py-1" confirmMessage={`Void "${e.description}" (${formatMoney(e.amountInCents, e.currency)}, paid by ${e.paidById === me.id ? "you" : e.paidBy.name})? It stops counting toward everyone's balances in ${group.name}.${e.receiptId ? " Its receipt file is removed for good and does not come back if restored." : ""} You or the payer can restore it later.`}>Void</ConfirmButton>
                        </form>
                      ) : e.paidById === me.id || e.voidedById === me.id ? (
                        <form action={restoreExpenseForm}>
                          <input type="hidden" name="expenseId" value={e.id} />
                          <button type="submit" className="inline-flex min-h-11 items-center font-medium text-brand hover:underline md:min-h-0 md:py-1">Restore</button>
                        </form>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <Card>
            <h2 className="mb-4 text-lg font-semibold">Add expense</h2>
            <GroupExpenseForm
              groupId={id}
              baseCurrency={group.baseCurrency}
              meId={me.id}
              members={group.members
                .filter((m) => m.status === "MEMBER")
                .map((m) => ({ id: m.userId, name: m.user.name, email: m.user.email }))}
            />
          </Card>

          <section aria-label="Group spending" className="rounded-2xl bg-white px-5 py-5">
            <h2 className="mb-4 text-lg font-semibold">Group spending</h2>
            <GroupSpending byMonth={byMonth} byCategory={byCategory} byPayer={byPayer} currency={group.baseCurrency} />
            {largestExpenses.length > 0 && (
              <div className="mt-8">
                <h3 className="mb-1 font-semibold">Largest expenses</h3>
                <div className="divide-y divide-neutral-100">
                  {largestExpenses.map(({ e, base }) => (
                    <div key={e.id} className="flex min-h-[52px] items-center gap-3 py-2 md:min-h-12">
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-base font-medium">{e.description}</span>
                        <span className="block text-[13px] text-neutral-500">{e.category} · Paid by {e.paidById === me.id ? "You" : e.paidBy.name} · {e.date.toISOString().slice(0, 10)}</span>
                      </span>
                      <span className="shrink-0 text-base font-semibold tabular-nums">{formatMoneySymbol(base, group.baseCurrency)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "balances" && group.members.filter((m) => m.status === "MEMBER").length === 1 && group.expenses.length === 0 && group.settlements.length === 0 && (
        <div className="space-y-8">
          <Card>
            <h2 className="mb-1 text-lg font-semibold">{group.members.some((m) => m.status === "INVITED") ? "Waiting for your invitation to be accepted" : "Invite people to split with"}</h2>
            <p className="mb-4 text-sm text-neutral-500">
              {group.members.some((m) => m.status === "INVITED")
                ? `1 member · ${group.members.filter((m) => m.status === "INVITED").length} invited · 0 expenses. Balances, the coin, and the settle plan appear here once someone accepts or you add an expense. Nothing is charged to invited people before they accept.`
                : "This group is just you so far. Invite someone and balances, the coin, and the settle plan appear here. They become members only when they accept."}
            </p>
            <InviteMembersForm groupId={id} friends={inviteFriends} initialEmail={inviteEmailEcho} />
          </Card>
          <ScanActionCluster
            scanLabel="Scan a receipt"
            scanAriaLabel={`Scan a receipt into ${group.name}`}
            scanDestination={`/expenses/new?scan=1&group=${id}`}
            addLabel="Add expense"
            addAriaLabel={`Add an expense to ${group.name}`}
            addHref={`/expenses/new?group=${id}`}
          />
        </div>
      )}

      {tab === "balances" && !(group.members.filter((m) => m.status === "MEMBER").length === 1 && group.expenses.length === 0 && group.settlements.length === 0) && (
        <div className="space-y-8">
          <Card className="px-5 py-5">
            <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
              <CoinDisc
                fraction={coinFraction(owedToMeInGroup, iOweInGroup)}
                size={128}
                ariaLabel={
                  myBalance === 0
                    ? `You're settled up in ${group.name}.`
                    : myBalance > 0
                      ? `You're owed ${formatMoney(myBalance, group.baseCurrency)} in ${group.name}.`
                      : `You owe ${formatMoney(-myBalance, group.baseCurrency)} in ${group.name}.`
                }
              >
                {myBalance === 0 ? (
                  <CoinCenterPill amount="All settled" coinSize={128} maxFontPx={13} />
                ) : (
                  <CoinCenterPill
                    amount={`${myBalance > 0 ? "+" : "−"}${formatMoneySymbol(Math.abs(myBalance), group.baseCurrency)}`}
                    coinSize={128}
                    toneClass={myBalance > 0 ? "text-brand" : "text-owe"}
                  />
                )}
              </CoinDisc>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold uppercase tracking-widest text-neutral-400">Your share of this group</div>
                <div className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${myBalance > 0 ? "text-brand" : myBalance < 0 ? "text-owe" : "text-ink"}`}>
                  {myBalance === 0
                    ? "You're settled up"
                    : myBalance > 0
                      ? `${formatMoney(myBalance, group.baseCurrency)} owed to you`
                      : `${formatMoney(-myBalance, group.baseCurrency)} you owe`}
                </div>
                <p className="mt-1 text-sm text-neutral-500">
                  {groupCoinSubline({ paidCents: paidByMeInGroup, shareCents: myShareInGroup, settlementsReceivedCents: settlementsReceivedInGroup, settlementsPaidCents: settlementsPaidInGroup, currency: group.baseCurrency })}
                </p>
                <p className="mt-1 text-[13px] text-neutral-400">Teal is what the settle plan pays you, orange is what it has you pay.</p>
              </div>
            </div>
            <div className="mt-5 border-t border-neutral-100 pt-4">
              <div className="mb-3 text-xs font-bold uppercase tracking-widest text-neutral-400">Everyone&rsquo;s coin</div>
              <div className="flex flex-wrap gap-x-5 gap-y-4">
                {memberBalanceRows.map(({ uid, value }) => (
                  <div key={uid} className="flex min-w-16 flex-col items-center text-center">
                    <MiniCoin
                      netCents={value}
                      size={52}
                      ariaLabel={
                        value === 0
                          ? `${uid === me.id ? "You are" : `${nameOf(uid)} is`} settled up in ${group.name}.`
                          : value > 0
                            ? `${uid === me.id ? "You get" : `${nameOf(uid)} gets`} back ${formatMoney(value, group.baseCurrency)} in ${group.name}.`
                            : `${uid === me.id ? "You owe" : `${nameOf(uid)} owes`} ${formatMoney(-value, group.baseCurrency)} in ${group.name}.`
                      }
                    />
                    <div className="mt-1.5 min-h-8 max-w-24 break-words text-xs font-semibold leading-4">{uid === me.id ? "You" : nameOf(uid)}</div>
                    <div className={`whitespace-nowrap text-xs font-bold tabular-nums ${value > 0 ? "text-brand" : value < 0 ? "text-owe" : "text-neutral-400"}`}>
                      {value === 0 ? "settled" : `${value > 0 ? "+" : "−"}${formatMoneySymbol(Math.abs(value), group.baseCurrency)}`}
                    </div>
                  </div>
                ))}
                {group.members.filter((m) => m.status === "INVITED").map((m) => (
                  <div key={m.userId} className="flex min-w-16 flex-col items-center text-center opacity-70">
                    <CoinDisc fraction={null} size={52} ariaLabel={`${m.user.email}: invitation pending.`} />
                    <div title={m.user.email} className="mt-1.5 min-h-8 w-24 max-w-24 truncate text-xs font-semibold leading-4">{m.user.email}</div>
                    <div className="text-xs font-bold text-neutral-400">invited</div>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <ScanActionCluster
            scanLabel="Scan a receipt"
            scanAriaLabel={`Scan a receipt into ${group.name}`}
            scanDestination={`/expenses/new?scan=1&group=${id}`}
            addLabel="Add expense"
            addAriaLabel={`Add an expense to ${group.name}`}
            addHref={`/expenses/new?group=${id}`}
          />

          <section aria-label="Settle this group">
            <h2 className="text-lg font-semibold">Settle this group</h2>
            <p className="mb-2 text-sm text-neutral-500">
              The simplest way to settle this group on its own — fewer payments, everyone&rsquo;s total stays the same,
              and balances outside this group are untouched.
            </p>
            {group.settlements.some((s) => s.status === "PENDING") && (
              <p className="mb-2 rounded-xl bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
                {group.settlements.filter((s) => s.status === "PENDING").length} pending payment{group.settlements.filter((s) => s.status === "PENDING").length === 1 ? " isn't" : "s aren't"} counted in these balances or this plan yet — confirm or reject {group.settlements.filter((s) => s.status === "PENDING").length === 1 ? "it" : "them"} below before paying.
              </p>
            )}
            {debts.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">
                All settled in this group. Any balances with these people outside the group stay separate.
              </p>
            ) : (
              <>
              {myBalance === 0 && (
                <p className="mb-2 rounded-xl bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
                  You&rsquo;re settled in this group — the payments below are between other members.
                </p>
              )}
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
                {debts.map((d, i) => (
                  <SettleRow
                    key={i}
                    fromName={d.from === me.id ? "You" : nameOf(d.from)}
                    fromSeed={seedOf(d.from)}
                    fromAvatarName={d.from === me.id ? nameOf(me.id) : undefined}
                    toName={d.to === me.id ? "You" : nameOf(d.to)}
                    toSeed={seedOf(d.to)}
                    toAvatarName={d.to === me.id ? nameOf(me.id) : undefined}
                    amountCents={d.amountInCents}
                    currency={group.baseCurrency}
                    tone={d.from === me.id ? "owe" : d.to === me.id ? "owed" : "neutral"}
                    action={settleAction(d, `/groups/${id}?tab=balances`)}
                  />
                ))}
              </div>
              </>
            )}
          </section>

          <section aria-label="Everyone">
            <h2 className="mb-1 text-lg font-semibold">Everyone</h2>
            {activeBalanceRows.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">Everyone is settled up in this group.</p>
            ) : (
              <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
                {activeBalanceRows.map(({ uid, value }) => (
                  <BalanceRow
                    key={uid}
                    name={uid === me.id ? "You" : nameOf(uid)}
                    avatarName={uid === me.id ? nameOf(me.id) : undefined}
                    seed={seedOf(uid)}
                    wrapName
                    direction={value > 0 ? "gets back" : "owes"}
                    amountCents={value}
                    currency={group.baseCurrency}
                    tone={value > 0 ? "owed" : "owe"}
                  />
                ))}
              </div>
            )}
            {settledMembers.length > 0 && activeBalanceRows.length > 0 && (
              <p className="mt-2 px-2 text-[13px] text-neutral-400">
                Settled up: {settledMembers.map((r) => (r.uid === me.id ? "You" : nameOf(r.uid))).join(", ")}
              </p>
            )}
          </section>

          {group.settlements.length > 0 && (
          <section aria-label="Recorded payments" className="rounded-2xl bg-white px-5 py-5">
            <div>
              <h2 className="mb-1 text-lg font-semibold">Recorded payments</h2>
              {group.settlements.map((s) => (
                <div key={s.id} className="flex min-h-[52px] flex-wrap items-center gap-2 border-t border-neutral-100 py-2 text-sm text-neutral-600 first:border-t-0 md:min-h-12">
                  <span className="min-w-0 flex-1 basis-48">{s.fromUserId === me.id ? "You" : s.fromUser.name} paid {s.toUserId === me.id ? "you" : s.toUser.name} <b className="whitespace-nowrap tabular-nums">{formatMoney(s.amountInCents, s.currency)}</b>{s.paidCurrency && s.paidAmountInCents !== null ? <> · paid <b className="whitespace-nowrap tabular-nums">{formatMoney(s.paidAmountInCents, s.paidCurrency)}</b>{s.rateSource ? ` (${s.rateSource}${s.rateDate ? `, ${s.rateDate}` : ""})` : ""}</> : null} · <span className="whitespace-nowrap"><LocalDate iso={s.createdAt.toISOString()} /></span>
                    {s.status === "PENDING" && <span className="ml-2 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">Pending confirmation</span>}
                    {s.status === "VOIDED" && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span>}
                    {s.status === "VOID_REQUESTED" && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700">Void requested</span>}
                  </span>
                  {/* Actions move together (verifier finding): Confirm and
                      Reject must never split across lines on mobile. */}
                  <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {s.status === "PENDING" && s.recordedById !== me.id && (s.fromUserId === me.id || s.toUserId === me.id) && (
                    <>
                      <form action={confirmSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <Button type="submit" className="px-2.5 py-1 text-xs">Confirm</Button>
                      </form>
                      <form action={rejectSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <ConfirmButton variant="secondary" className="px-2.5 py-1 text-xs" confirmMessage={`Reject this payment? ${s.fromUserId === me.id ? "You" : s.fromUser.name} paid ${s.toUserId === me.id ? "you" : s.toUser.name} ${formatMoney(s.amountInCents, s.currency)}. It won't count toward balances, this can't be undone, and they'd need to record it again.`}>Reject</ConfirmButton>
                      </form>
                    </>
                  )}
                  {((s.status === "PENDING" && s.recordedById === me.id) || s.status === "CONFIRMED") && (s.fromUserId === me.id || s.toUserId === me.id) && (
                    <form action={voidSettlementForm}>
                      <input type="hidden" name="settlementId" value={s.id} />
                      <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                      {s.status === "PENDING" ? (
                        <ConfirmButton variant="ghost" className="px-2.5 py-1 text-xs text-neutral-600 hover:text-red-700" confirmMessage={`Cancel this entry? ${s.fromUserId === me.id ? "You" : s.fromUser.name} paid ${s.toUserId === me.id ? "you" : s.toUser.name} ${formatMoney(s.amountInCents, s.currency)}. It won't count toward balances, this can't be undone, and you'd need to record it again.`}>Cancel entry</ConfirmButton>
                      ) : (
                        <ConfirmButton variant="ghost" className="whitespace-nowrap px-2.5 py-1 text-xs text-neutral-600 hover:text-red-700" confirmMessage={`Ask ${s.fromUserId === me.id ? s.toUser.name : s.fromUser.name} to void this settlement? ${s.fromUserId === me.id ? "You" : s.fromUser.name} paid ${s.toUserId === me.id ? "you" : s.toUser.name} ${formatMoney(s.amountInCents, s.currency)}. It keeps counting until they agree, and you can withdraw the request.`}>Request void</ConfirmButton>
                      )}
                    </form>
                  )}
                  {s.status === "VOID_REQUESTED" && (s.fromUserId === me.id || s.toUserId === me.id) && s.voidRequestedById !== me.id && (
                    <>
                      <form action={confirmVoidSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <Button type="submit" className="whitespace-nowrap px-2.5 py-1 text-xs">Agree to void</Button>
                      </form>
                      <form action={rejectVoidSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <Button type="submit" variant="secondary" className="whitespace-nowrap px-2.5 py-1 text-xs">Keep it</Button>
                      </form>
                    </>
                  )}
                  {s.status === "VOID_REQUESTED" && s.voidRequestedById === me.id && (
                    <form action={rejectVoidSettlementForm}>
                      <input type="hidden" name="settlementId" value={s.id} />
                      <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                      <Button type="submit" variant="ghost" className="px-2.5 py-1 text-xs text-neutral-600">Withdraw void request</Button>
                    </form>
                  )}
                  </div>
                </div>
              ))}
            </div>
          </section>
          )}
        </div>
      )}

      {tab === "members" && (
        <div className="space-y-4">
          <Card className="divide-y divide-neutral-100 py-2">
            {group.members.map((m) => (
              <div key={m.userId} className="flex min-h-11 items-center gap-3 px-2 py-2">
                {/* N6: before someone accepts, show only the invited email
                    (never the account's real name — that was an email->name
                    oracle). After acceptance, co-members see the name;
                    the email itself is shown only to its owner. */}
                <Avatar name={m.status === "INVITED" ? m.user.email : m.user.name} seed={m.user.email} size="balance" glyph={m.status === "INVITED" ? "@" : undefined} />
                <div className="min-w-0 flex-1">
                  {m.status === "INVITED" ? (
                    <>
                      <div className="truncate text-base font-medium">{m.user.email}</div>
                      <div className="text-[13px] text-neutral-500">invitation pending{m.user.isPlaceholder ? " · not signed up yet" : ""}</div>
                    </>
                  ) : (
                    <>
                      <div className="break-words text-base font-medium">{m.userId === me.id ? "You" : m.user.name}{m.user.isPro ? " · Pro" : ""}</div>
                      <div className="text-[13px] text-neutral-500">Joined <LocalDate iso={m.joinedAt.toISOString()} />{m.user.isPlaceholder ? " · not signed up yet" : ""}</div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </Card>
          <Card>
            <h2 className="mb-1 text-lg font-semibold">Invite members</h2>
            <p className="mb-4 text-sm text-neutral-500">They become members only when they accept. Nothing is charged to them before that.</p>
            <InviteMembersForm groupId={id} friends={inviteFriends} initialEmail={inviteEmailEcho} />
          </Card>
          <Card>
            <h2 className="mb-1 font-semibold">Leave this group</h2>
            <p className="mb-3 text-sm text-neutral-500">You&rsquo;ll stop seeing new expenses here. Expenses you&rsquo;re already part of stay as history, and your balance here does not go away by leaving.</p>
            <form action={leaveGroupForm}>
              <input type="hidden" name="groupId" value={id} />
              <ConfirmButton variant="secondary" className="text-red-700" confirmMessage={`Leave ${group.name}? ${myBalance < 0 ? `You owe ${formatMoney(-myBalance, group.baseCurrency)} here — leaving does not erase that. ` : myBalance > 0 ? `You're owed ${formatMoney(myBalance, group.baseCurrency)} here — leaving does not settle that. ` : "You're settled up here. "}Your past expenses stay as history, and rejoining needs a new invitation.`}>Leave group</ConfirmButton>
            </form>
          </Card>
        </div>
      )}

      {tab === "activity" && (
        <div className="space-y-6">
          <section aria-label="Group activity" className="rounded-2xl bg-white px-5 py-5">
            <h2 className="mb-1 text-lg font-semibold">Activity</h2>
            {group.activities.length === 0 ? (
              <p className="text-sm text-neutral-500">No activity yet.</p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {group.activities.map((a) => (
                  <div key={a.id} className="flex min-h-[52px] flex-col justify-center py-2 md:min-h-12">
                    <span className="text-sm text-ink">{renderActivity(a, activityLabelOf)}</span>
                    <span className="text-[13px] tabular-nums text-neutral-400"><LocalDateTime iso={a.createdAt.toISOString()} /></span>
                  </div>
                ))}
              </div>
            )}
          </section>
          <Card>
            <h2 className="mb-1 font-semibold">Trip Pass</h2>
            <p className="mb-2 text-sm text-neutral-500">{group.tripPasses.some((p) => hasProAccess({ isPro: false }, [p])) ? "An active Trip Pass gives this group Pro access." : "No active Trip Pass. A Pro member can grant one for 30 days."}</p>
            {me.isPro ? (
              <form action={grantTripPassForm}><input type="hidden" name="groupId" value={id} /><Button type="submit">Grant Trip Pass (as you)</Button></form>
            ) : (
              <p className="text-sm text-neutral-500">You&rsquo;re not a Pro member, so you can&rsquo;t grant a Trip Pass.</p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
