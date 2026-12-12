import { notFound } from "next/navigation";
import { flashText } from "@/lib/flash";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getMyGroup } from "@/lib/data";
import { prisma } from "@/lib/db";
import { renderActivity, userLabel, type LabelUser } from "@/lib/activity-render";
import { formatMoney } from "@/lib/format";
import { computeBalances, computeSimplifiedDebts } from "@/lib/debt";
import { convertCurrency } from "@/lib/currency";
import { hasProAccess } from "@/lib/pro";
import { acceptGroupInviteForm, addGroupExpenseForm, addGroupMemberForm, blockUserForm, confirmSettlementForm, confirmVoidSettlementForm, declineGroupInviteForm, deleteExpenseForm, grantTripPassForm, leaveGroupForm, recordSettlementForm, rejectSettlementForm, rejectVoidSettlementForm, restoreExpenseForm, voidSettlementForm } from "../../actions";
import { SpendingCharts } from "@/components/Charts";
import { CategorySelect } from "@/components/CategorySelect";
import { Avatar } from "@/components/Avatar";
import { Button, Card, Input, Label, selectClass } from "@/components/ui/ui";
import { DivergingBalanceRow, SettleCard } from "@/components/BalanceViz";
import { maxAbsBalance } from "@/lib/balance-viz";
export const dynamic = "force-dynamic";

export default async function GroupPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; view?: string; notice?: string; error?: string }> }) {
  const me = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const tab = sp.tab ?? "expenses";
  // Membership-scoped fetch: a non-member gets a 404, never the group's data.
  const group = await getMyGroup(me.id, id).catch(() => null);
  if (!group) notFound();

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
                <Button type="submit" variant="ghost" className="text-red-600">Block inviter</Button>
              </form>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const balances = computeBalances(group.expenses);
  // Apply this group's CONFIRMED settlements on top of expense balances
  // (N3: pending settlements move nothing until the other party confirms;
  // R6: VOID_REQUESTED still counts until the other party agrees).
  for (const s of group.settlements) {
    if (s.status !== "CONFIRMED" && s.status !== "VOID_REQUESTED") continue;
    balances.set(s.fromUserId, (balances.get(s.fromUserId) ?? 0) + s.amountInCents);
    balances.set(s.toUserId, (balances.get(s.toUserId) ?? 0) - s.amountInCents);
  }
  const debts = computeSimplifiedDebts(balances);
  const nameOf = (uid: string) => group.members.find((m) => m.userId === uid)?.user.name ?? "Former member";
  const seedOf = (uid: string) => group.members.find((m) => m.userId === uid)?.user.email;
  const myBalance = balances.get(me.id) ?? 0;
  // Member net positions for the diverging bars: every current member
  // (plus anyone with a lingering balance), creditors first; settled
  // members collapse into one muted line.
  const memberBalanceRows = [
    ...group.members.filter((m) => m.status === "MEMBER").map((m) => m.userId),
    ...[...balances.keys()].filter((uid) => !group.members.some((m) => m.userId === uid)),
  ].map((uid) => ({ uid, value: balances.get(uid) ?? 0 }));
  const activeBalanceRows = memberBalanceRows.filter((r) => r.value !== 0).sort((a, b) => b.value - a.value);
  const settledMembers = memberBalanceRows.filter((r) => r.value === 0);
  const groupMaxAbs = maxAbsBalance(memberBalanceRows.map((r) => r.value));
  const settleAction = (d: { from: string; to: string; amountInCents: number }, back: string) =>
    d.from === me.id || d.to === me.id ? (
      <form action={recordSettlementForm}>
        <input type="hidden" name="fromUserId" value={d.from} />
        <input type="hidden" name="toUserId" value={d.to} />
        <input type="hidden" name="groupId" value={id} />
        <input type="hidden" name="currency" value={group.baseCurrency} />
        <input type="hidden" name="amount" value={(d.amountInCents / 100).toFixed(2)} />
        <input type="hidden" name="back" value={back} />
        <Button type="submit" variant="owe">Record payment</Button>
      </form>
    ) : undefined;

  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const byMonthMap = new Map<string, number>(); const byCatMap = new Map<string, number>(); const byPayerMap = new Map<string, number>();
  for (const e of group.expenses) {
    if (e.voidedAt) continue; // voided expenses don't count as spending
    const base = convertCurrency(e.amountInCents, e.currency, group.baseCurrency);
    const monthKey = e.date.toISOString().slice(0, 7); // yyyy-mm, sorts chronologically
    byMonthMap.set(monthKey, (byMonthMap.get(monthKey) ?? 0) + base / 100);
    byCatMap.set(e.category, (byCatMap.get(e.category) ?? 0) + base / 100);
    byPayerMap.set(e.paidBy.name, (byPayerMap.get(e.paidBy.name) ?? 0) + base / 100);
  }
  const byMonth = [...byMonthMap.entries()].sort().map(([key, amount]) => ({ month: `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`, amount }));
  const largestExpenses = group.expenses
    .filter((e) => !e.voidedAt)
    .map((e) => ({ e, base: convertCurrency(e.amountInCents, e.currency, group.baseCurrency) }))
    .sort((a, b) => b.base - a.base)
    .slice(0, 5);
  const tabs = [
    { key: "expenses", label: "Expenses" },
    { key: "balances", label: "Balances" },
    { key: "settle", label: "Settle Up" },
    { key: "charts", label: "Charts" },
    { key: "members", label: "Members" },
    { key: "activity", label: "Activity" },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-light text-xl font-bold text-brand-dark">{group.name.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-2xl font-bold">{group.name}</h1>
          <p className="text-sm text-neutral-500">
            Base currency {group.baseCurrency} ·{" "}
            <span className={myBalance > 0 ? "font-semibold text-brand" : myBalance < 0 ? "font-semibold text-owe" : ""}>
              {myBalance === 0 ? "you are settled up in this group" : myBalance > 0 ? `you are owed ${formatMoney(myBalance, group.baseCurrency)}` : `you owe ${formatMoney(-myBalance, group.baseCurrency)}`}
            </span>
          </p>
        </div>
        <Link href={`/expenses/new`}><Button>+ Add expense</Button></Link>
      </div>
      {flashText(sp.notice, "notice") && <div className="rounded-lg border border-brand/40 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}

      <nav className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link key={t.key} href={`/groups/${id}?tab=${t.key}`} className={`inline-flex min-h-11 items-center rounded-lg px-3 py-1.5 text-sm font-medium md:min-h-0 ${tab === t.key ? "bg-brand text-white" : "border border-neutral-300 bg-white hover:border-brand"}`}>{t.label}</Link>
        ))}
      </nav>

      {tab === "expenses" && (
        <div className="space-y-4">
          <div className="space-y-2">
            {group.expenses.length === 0 && <Card className="p-6 text-center text-sm text-neutral-500">No expenses in this group yet — add the first one below.</Card>}
            {group.expenses.map((e) => (
              <Card key={e.id} className="py-3">
                <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-medium">{e.description} <span className="text-sm font-normal text-neutral-500">({e.category})</span>{e.voidedAt && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span>}</span><b className={e.voidedAt ? "shrink-0 tabular-nums text-neutral-400 line-through" : "shrink-0 tabular-nums"}>{formatMoney(e.amountInCents, e.currency)}</b></div>
                <div className="text-sm text-neutral-500">Paid by {e.paidBy.name} · {e.date.toISOString().slice(0, 10)} · splits: {e.splits.map((s) => `${nameOf(s.userId)} ${formatMoney(s.amountOwedInCents, e.currency)}`).join(", ")}{e.voidedAt ? ` · voided by ${e.voidedById ? nameOf(e.voidedById) : "a participant"} on ${e.voidedAt.toISOString().slice(0, 10)} — no longer counts` : ""}</div>
                {e.notes && <div className="text-sm text-neutral-500">📝 {e.notes}</div>}
                {e.receiptId && <Link className="inline-flex min-h-11 items-center text-sm font-medium text-brand hover:underline md:min-h-0" href={`/receipts/${e.id}`}>Receipt / itemize</Link>}
                <div className="mt-1 flex items-center gap-3 text-sm">
                  {!e.voidedAt && <Link className="inline-flex min-h-11 items-center font-medium text-brand hover:underline md:min-h-0" href={`/expenses/${e.id}/edit`}>Edit</Link>}
                  {!e.voidedAt ? (
                    <form action={deleteExpenseForm}>
                      <input type="hidden" name="expenseId" value={e.id} />
                      <button type="submit" className="inline-flex min-h-11 items-center font-medium text-red-600 hover:underline md:min-h-0">Void</button>
                    </form>
                  ) : e.paidById === me.id ? (
                    <form action={restoreExpenseForm}>
                      <input type="hidden" name="expenseId" value={e.id} />
                      <button type="submit" className="inline-flex min-h-11 items-center font-medium text-brand hover:underline md:min-h-0">Restore</button>
                    </form>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
          <Card>
            <h2 className="mb-2 font-semibold">Add expense to this group</h2>
            <form action={addGroupExpenseForm} className="space-y-2">
              <input type="hidden" name="groupId" value={id} />
              <div><Label>Description</Label><Input name="description" required maxLength={200} /></div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div><Label>Amount</Label><Input name="amount" type="number" step="0.01" min="0.01" required /></div>
                <div><Label>Currency</Label><Input name="currency" defaultValue={group.baseCurrency} maxLength={3} /></div>
                <div className="col-span-2 sm:col-span-1"><Label>Category</Label><CategorySelect /></div>
              </div>
              <div><Label>Paid by</Label>
                <select name="paidById" className={`${selectClass} w-full`} defaultValue={me.id}>
                  {group.members.filter((m) => m.status === "MEMBER").map((m) => <option key={m.userId} value={m.userId}>{m.userId === me.id ? "You" : m.user.name}</option>)}
                </select></div>
              <div><Label>Split mode</Label>
                <select name="mode" className={`${selectClass} w-full`}><option value="equal">Equal</option><option value="exact">Exact amounts</option><option value="percentage">Percentages</option><option value="shares">Shares (weights)</option></select></div>
              <div className="space-y-1 text-sm">
                {group.members.filter((m) => m.status === "MEMBER").map((m) => (
                  <div key={m.userId} className="flex flex-wrap items-center gap-2">
                    <label className="flex min-h-11 min-w-0 flex-1 basis-36 cursor-pointer items-center gap-2"><input type="checkbox" name="participantIds" value={m.userId} defaultChecked className="h-4 w-4 shrink-0 accent-[#1cc29f]" /> <span className="truncate">{m.userId === me.id ? "You" : m.user.name}</span></label>
                    <Input name={`pct_${m.userId}`} type="number" placeholder="% (percentage mode)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" />
                    <Input name={`exact_${m.userId}`} type="number" step="0.01" placeholder="$ (exact mode)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" />
                    <Input name={`share_${m.userId}`} type="number" min="1" max="1000" placeholder="Shares (default 1)" className="min-w-24 flex-1 sm:w-44 sm:flex-none" />
                  </div>
                ))}
              </div>
              <Button type="submit">Add expense</Button>
            </form>
          </Card>
        </div>
      )}

      {tab === "balances" && (
        <div className="space-y-4">
          <Card>
            <h2 className="mb-2 font-semibold">Member balances</h2>
            {activeBalanceRows.length === 0 ? (
              <p className="text-sm text-neutral-500">Everyone is settled up in this group. 🎉</p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {activeBalanceRows.map(({ uid, value }) => (
                  <DivergingBalanceRow
                    key={uid}
                    name={uid === me.id ? "You" : nameOf(uid)}
                    seed={seedOf(uid)}
                    valueCents={value}
                    maxAbsCents={groupMaxAbs}
                    caption={value > 0 ? `gets back ${formatMoney(value, group.baseCurrency)}` : `owes ${formatMoney(-value, group.baseCurrency)}`}
                  />
                ))}
              </div>
            )}
            {settledMembers.length > 0 && activeBalanceRows.length > 0 && (
              <p className="mt-2 border-t border-neutral-100 px-2 pt-2 text-sm text-neutral-400">
                Settled up: {settledMembers.map((r) => (r.uid === me.id ? "You" : nameOf(r.uid))).join(", ")}
              </p>
            )}
          </Card>

          <section aria-label="Simplest way to settle" className="space-y-2">
            <div>
              <h2 className="font-semibold">Simplest way to settle</h2>
              <p className="text-sm text-neutral-500">Fewer payments — everyone&rsquo;s total stays the same.</p>
            </div>
            {debts.length === 0 ? (
              <Card className="p-6 text-center text-sm text-neutral-500">All settled up in this group. 🎉</Card>
            ) : debts.map((d, i) => (
              <SettleCard
                key={i}
                fromName={d.from === me.id ? "You" : nameOf(d.from)}
                fromSeed={seedOf(d.from)}
                toName={d.to === me.id ? "You" : nameOf(d.to)}
                toSeed={seedOf(d.to)}
                amountCents={d.amountInCents}
                currency={group.baseCurrency}
                tone={d.from === me.id ? "owe" : d.to === me.id ? "owed" : "neutral"}
                // Land on the Settle Up tab after recording: that is
                // where the pending entry is visible, so the payment
                // cannot be recorded twice from this card unseen.
                action={settleAction(d, `/groups/${id}?tab=settle`)}
              />
            ))}
          </section>
        </div>
      )}

      {tab === "settle" && (
        <div className="space-y-4">
          {debts.length === 0 ? (
            <Card className="p-6 text-center text-sm text-neutral-500">All settled up in this group. 🎉</Card>
          ) : (
            <div className="space-y-2">
              {debts.map((d, i) => (
                <SettleCard
                  key={i}
                  fromName={d.from === me.id ? "You" : nameOf(d.from)}
                  fromSeed={seedOf(d.from)}
                  toName={d.to === me.id ? "You" : nameOf(d.to)}
                  toSeed={seedOf(d.to)}
                  amountCents={d.amountInCents}
                  currency={group.baseCurrency}
                  tone={d.from === me.id ? "owe" : d.to === me.id ? "owed" : "neutral"}
                  action={settleAction(d, `/groups/${id}?tab=settle`)}
                />
              ))}
            </div>
          )}
          {group.settlements.length > 0 && (
          <Card>
            <div>
              <h3 className="mb-1 text-sm font-semibold">Recorded payments</h3>
              {group.settlements.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2 py-1 text-sm text-neutral-600">
                  <span className="min-w-0 flex-1 basis-48">{s.fromUser.name} paid {s.toUser.name} <b className="tabular-nums">{formatMoney(s.amountInCents, s.currency)}</b> · {s.createdAt.toISOString().slice(0, 10)}
                    {s.status === "PENDING" && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">Pending confirmation</span>}
                    {s.status === "VOIDED" && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-semibold text-neutral-500">Voided</span>}
                    {s.status === "VOID_REQUESTED" && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700">Void requested</span>}
                  </span>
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
                        <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">Reject</Button>
                      </form>
                    </>
                  )}
                  {((s.status === "PENDING" && s.recordedById === me.id) || s.status === "CONFIRMED") && (s.fromUserId === me.id || s.toUserId === me.id) && (
                    <form action={voidSettlementForm}>
                      <input type="hidden" name="settlementId" value={s.id} />
                      <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                      <Button type="submit" variant="ghost" className="px-2.5 py-1 text-xs text-neutral-400 hover:text-red-600">{s.status === "PENDING" ? "Cancel entry" : "Request void"}</Button>
                    </form>
                  )}
                  {s.status === "VOID_REQUESTED" && (s.fromUserId === me.id || s.toUserId === me.id) && s.voidRequestedById !== me.id && (
                    <>
                      <form action={confirmVoidSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <Button type="submit" className="px-2.5 py-1 text-xs">Agree to void</Button>
                      </form>
                      <form action={rejectVoidSettlementForm}>
                        <input type="hidden" name="settlementId" value={s.id} />
                        <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                        <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">Keep it</Button>
                      </form>
                    </>
                  )}
                  {s.status === "VOID_REQUESTED" && s.voidRequestedById === me.id && (
                    <form action={rejectVoidSettlementForm}>
                      <input type="hidden" name="settlementId" value={s.id} />
                      <input type="hidden" name="back" value={`/groups/${id}?tab=balances`} />
                      <Button type="submit" variant="ghost" className="px-2.5 py-1 text-xs text-neutral-400">Withdraw void request</Button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          </Card>
          )}
        </div>
      )}

      {tab === "charts" && (
        <div className="space-y-4">
          <Card>
            {byMonth.length === 0 ? <p className="text-sm text-neutral-500">No spending to chart yet.</p> : (
              <SpendingCharts
                byMonth={byMonth}
                byCategory={[...byCatMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)}
                byPayer={[...byPayerMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)}
              />
            )}
          </Card>
          {largestExpenses.length > 0 && (
            <Card>
              <h3 className="mb-1 font-semibold">Largest expenses</h3>
              <p className="mb-2 text-sm text-neutral-500">The biggest charges in this group so far, in {group.baseCurrency}.</p>
              <div className="divide-y divide-neutral-100">
                {largestExpenses.map(({ e, base }, i) => (
                  <div key={e.id} className="flex min-h-11 items-center gap-3 py-2">
                    <span className="w-6 text-sm font-bold text-neutral-400">#{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{e.description}</span>
                      <span className="block text-xs text-neutral-500">Paid by {e.paidBy.name} · {e.date.toISOString().slice(0, 10)} · {e.category}</span>
                    </span>
                    <b className="shrink-0 tabular-nums">{formatMoney(base, group.baseCurrency)}</b>
                  </div>
                ))}
              </div>
            </Card>
          )}
          {byPayerMap.size > 0 && (
            <Card>
              <h3 className="mb-1 font-semibold">Who fronted the money</h3>
              <div className="divide-y divide-neutral-100">
                {[...byPayerMap.entries()].sort((a, b) => b[1] - a[1]).map(([name, cents], i) => {
                  const total = [...byPayerMap.values()].reduce((s, v) => s + v, 0);
                  return (
                    <div key={name} className="flex min-h-11 items-center gap-3 py-2 text-sm">
                      <span className="w-6 font-bold text-neutral-400">#{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
                      <span className="text-neutral-500">{total > 0 ? `${Math.round((cents / total) * 100)}%` : ""}</span>
                      <b className="shrink-0 tabular-nums">{formatMoney(Math.round(cents * 100), group.baseCurrency)}</b>
                    </div>
                  );
                })}
              </div>
            </Card>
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
                <Avatar name={m.status === "INVITED" ? m.user.email : m.user.name} seed={m.user.email} size="sm" />
                <div className="min-w-0 flex-1">
                  {m.status === "INVITED" ? (
                    <>
                      <div className="truncate font-medium">{m.user.email}</div>
                      <div className="text-xs text-neutral-500">invitation pending{m.user.isPlaceholder ? " · not signed up yet" : ""}</div>
                    </>
                  ) : (
                    <>
                      <div className="truncate font-medium">{m.userId === me.id ? "You" : m.user.name}{m.user.isPro ? " · Pro" : ""}</div>
                      <div className="truncate text-xs text-neutral-500">{m.userId === me.id ? m.user.email : `Joined ${m.joinedAt.toISOString().slice(0, 10)}`}</div>
                    </>
                  )}
                </div>
              </div>
            ))}
          </Card>
          <Card>
            <h2 className="mb-1 font-semibold">Invite a member by email</h2>
            <p className="mb-3 text-sm text-neutral-500">They&rsquo;ll get an invitation and become a member only when they accept — no account needed to be invited. Nothing is charged to them before they accept.</p>
            <form action={addGroupMemberForm} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="groupId" value={id} />
              <div className="w-full min-w-0 flex-1 sm:min-w-64"><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" required placeholder="friend@example.com" /></div>
              <Button type="submit">Send invitation</Button>
            </form>
          </Card>
          <Card>
            <h2 className="mb-1 font-semibold">Leave this group</h2>
            <p className="mb-3 text-sm text-neutral-500">You&rsquo;ll stop seeing new expenses here. Expenses you&rsquo;re already part of stay as history.</p>
            <form action={leaveGroupForm}>
              <input type="hidden" name="groupId" value={id} />
              <Button type="submit" variant="secondary" className="text-red-600">Leave group</Button>
            </form>
          </Card>
        </div>
      )}

      {tab === "activity" && (
        <div className="space-y-3">
          <Card>{group.activities.length === 0 ? <p className="text-sm text-neutral-500">No activity yet.</p> : group.activities.map((a) => <div key={a.id} className="py-1 text-sm">{a.createdAt.toISOString().slice(0, 16).replace("T", " ")} — {renderActivity(a, activityLabelOf)}</div>)}</Card>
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
