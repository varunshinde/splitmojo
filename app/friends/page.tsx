import Link from "next/link";
import { cookies } from "next/headers";
import { FRIEND_ADD_ECHO_COOKIE, parseAuthFormEcho } from "@/lib/auth-form-echo";
import { flashText } from "@/lib/flash";
import { requireUser } from "@/lib/auth";
import { getBlockedUsers, getFriendRequests, getFriends, getMyExpenses, getMyGroups, getMySettlements } from "@/lib/data";
import { scopeBreakdown } from "@/lib/scopes";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { acceptFriendForm, addFriendForm, blockUserForm, cancelFriendRequestForm, declineFriendForm, removeFriendForm } from "../actions";
import { Avatar } from "@/components/Avatar";
import { CoinDisc, MiniCoin } from "@/components/Coins";
import { Button, buttonClass, Card, Input, Label } from "@/components/ui/ui";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
export const dynamic = "force-dynamic";

export default async function FriendsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const cur = me.defaultCurrency;
  const [friends, requests, blocked, expensesRaw, settlementsRaw, groups] = await Promise.all([
    getFriends(me.id),
    getFriendRequests(me.id),
    getBlockedUsers(me.id),
    getMyExpenses(me.id),
    getMySettlements(me.id),
    getMyGroups(me.id),
  ]);
  // Scope totals (#125): outside pairwise + group plan transfers, so a
  // settled group never leaves a phantom balance on this list.
  const breakdowns = new Map(
    friends.map((friend) => [
      friend.id,
      scopeBreakdown(
        me.id,
        friend.id,
        expensesRaw
          .filter((e) => !e.groupId && ((e.paidById === me.id && e.splits.some((x) => x.userId === friend.id)) || (e.paidById === friend.id && e.splits.some((x) => x.userId === me.id))))
          .map((e) => expenseToCurrency(e, cur)),
        settlementsRaw
          .filter((x) => !x.groupId && ((x.fromUserId === me.id && x.toUserId === friend.id) || (x.fromUserId === friend.id && x.toUserId === me.id)))
          .map((x) => settlementToCurrency(x, cur)),
        groups
          .filter((g) => g.members.some((m) => m.userId === friend.id && m.status === "MEMBER"))
          .map((g) => ({
            id: g.id,
            name: g.name,
            expenses: g.expenses.map((e) => expenseToCurrency(e, cur)),
            settlements: g.settlements.map((x) => settlementToCurrency(x, cur)),
          })),
      ),
    ]),
  );
  const nets = new Map([...breakdowns.entries()].map(([id, b]) => [id, b.totalCents]));
  // #309: prefill the typed email after an add-friend error (httpOnly
  // cookie set by the action; never the URL). Notices never prefill.
  const addEmailEcho = sp.error ? parseAuthFormEcho((await cookies()).get(FRIEND_ADD_ECHO_COOKIE)?.value).email : "";
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Friends</h1>
        <p className="mt-1 text-sm text-neutral-500">Every balance is a coin — it tilts teal when they owe you, orange when you owe them. Bigger tilt, bigger balance.</p>
      </div>
      {flashText(sp.error, "error") && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}

      <Card>
        <h2 className="mb-1 text-lg font-semibold">Add a friend</h2>
        <p className="mb-3 text-sm text-neutral-500">You can split expenses with them right away, even before they accept. If they don&rsquo;t have an account yet, the request waits for that email.</p>
        <form action={addFriendForm} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="w-full min-w-0 flex-1 sm:min-w-64"><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" required autoComplete="email" placeholder="friend@example.com" defaultValue={addEmailEcho} /></div>
          <SubmitButton pendingLabel="Sending…" className="min-h-12 w-full sm:w-auto md:min-h-11">Send request</SubmitButton>
        </form>
      </Card>

      {requests.incoming.length > 0 && (
        <Card className="divide-y divide-neutral-100 p-2">
          <h2 className="px-2 pb-1 pt-2 font-semibold">Friend requests</h2>
          {requests.incoming.map((f) => (
            <div key={f.id} className="flex min-h-[52px] flex-col gap-y-2 px-2 py-2.5 md:min-h-12 md:flex-row md:items-center md:gap-x-3">
              {/* Mobile: identity full first row, actions together on
                  row two (#200). md:contents restores the desktop line. */}
              <div className="flex min-w-0 items-center gap-3 md:contents">
                <Avatar name={f.name} seed={f.email} size="balance" />
                <div className="min-w-0 flex-1 basis-40">
                  <div className="truncate text-base font-medium">{f.name}</div>
                  <div className="truncate text-[13px] text-neutral-500">{f.email} wants to split expenses with you</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1 md:contents">
              <form action={acceptFriendForm}>
                <input type="hidden" name="friendId" value={f.id} />
                <Button type="submit" className="min-h-11 px-3 text-sm md:min-h-0 md:py-1.5 md:text-xs">Accept</Button>
              </form>
              <form action={declineFriendForm}>
                <input type="hidden" name="friendId" value={f.id} />
                <Button type="submit" variant="secondary" className="min-h-11 px-3 text-sm md:min-h-0 md:py-1.5 md:text-xs">Decline</Button>
              </form>
              <form action={blockUserForm}>
                <input type="hidden" name="friendId" value={f.id} />
                <ConfirmButton variant="ghost" className="min-h-11 px-2 text-sm text-neutral-600 hover:text-red-700 md:min-h-0 md:py-1.5 md:text-xs" confirmMessage={`Block ${f.name}? They won't be able to send you friend requests or be added to your groups. You can unblock them later from this page.`}>Block</ConfirmButton>
              </form>
              </div>
            </div>
          ))}
        </Card>
      )}

      {requests.outgoing.length > 0 && (
        <Card className="divide-y divide-neutral-100 p-2">
          <h2 className="px-2 pb-1 pt-2 font-semibold">Requests you sent</h2>
          {requests.outgoing.map((f) => (
            <div key={f.id} className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2.5 md:min-h-12 md:flex-nowrap">
              {/* N6: show only the email I typed — rendering the account's
                  real name here would turn "add a friend" into an
                  email->name lookup oracle. The name appears once they
                  accept and become a friend. */}
              <Avatar name={f.email} seed={f.email} size="balance" glyph="@" />
              <div className="min-w-0 flex-1">
                <div className="break-all text-base font-medium">{f.email}</div>
                <div className="text-[13px] text-neutral-500">awaiting acceptance · you can split now</div>
              </div>
              <form action={cancelFriendRequestForm}>
                <input type="hidden" name="friendId" value={f.id} />
                <Button type="submit" variant="ghost" className="min-h-11 px-2 text-sm text-neutral-600 hover:text-red-700 md:min-h-0 md:py-1.5 md:text-xs">Cancel</Button>
              </form>
            </div>
          ))}
        </Card>
      )}

      {friends.length === 0 ? (
        <div className="flex items-center gap-4 rounded-2xl bg-white px-4 py-4">
          <CoinDisc fraction={null} size={46} ariaLabel="Settled coin: no friends yet." />
          <p className="text-sm text-neutral-500">No friends yet. Add one by email above — your first shared expense starts your first coin.</p>
        </div>
      ) : (
        <Card className="divide-y divide-neutral-100 p-2">
          {[...friends].sort((a, b) => Math.abs(nets.get(b.id) ?? 0) - Math.abs(nets.get(a.id) ?? 0)).map((f) => {
            const net = nets.get(f.id) ?? 0;
            // Scope honesty (#196): a bare cross-scope total reads as a
            // direct debt. When any group scope is nonzero, name each
            // nonzero scope dashboard-style; pure outside stays bare.
            const scopeRows = (breakdowns.get(f.id)?.rows ?? []).filter((row) => row.netCents !== 0);
            const scopeNote = scopeRows.some((row) => row.key !== "outside")
              ? scopeRows
                  .map((row) => `${row.label === "Outside groups" ? "Outside" : row.label.startsWith("In ") ? row.label.slice(3) : row.label} ${row.netCents > 0 ? "+" : "−"}${formatMoneySymbol(Math.abs(row.netCents), cur)}`)
                  .join(" · ")
              : null;
            // Deterministic two-line mobile row (ux-audit #66): coin +
            // identity + balance, then actions together — wrap points
            // never depend on email length. Desktop: one flex line.
            return (
              <div key={f.id} className="grid min-h-[52px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-2 py-2.5 md:flex md:min-h-12 md:flex-nowrap">
                {/* Coin + name + email are ONE link with a 44px+ target
                    (ux-audit #69: only the 24px name was tappable).
                    Balance stays text; + Expense / Remove / Block stay
                    separate targets below, never nested in this link.
                    The coin's own announcement is hidden inside the
                    link — name + email name it, balance sits beside. */}
                <Link
                  href={`/friends/${f.id}`}
                  aria-label={`${net === 0 ? `${f.name}: settled up` : net > 0 ? `${f.name} owes you ${formatMoney(net, cur)}` : `You owe ${f.name} ${formatMoney(-net, cur)}`}${scopeNote ? `. By scope: ${scopeNote}. Scopes settle separately.` : ""}${f.isPlaceholder ? ". Invited, not signed up yet." : ""}`}
                  className="flex min-h-11 min-w-0 items-center gap-3 rounded-lg hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:flex-1 md:basis-40"
                >
                  <span aria-hidden="true" className="shrink-0">
                    <MiniCoin
                      netCents={net}
                      ariaLabel={net === 0 ? `${f.name}: settled up.` : net > 0 ? `${f.name} owes you ${formatMoney(net, cur)}.` : `You owe ${f.name} ${formatMoney(-net, cur)}.`}
                    />
                  </span>
                  <span className="min-w-0">
                    {f.isPlaceholder ? (
                      <>
                        {/* #307: an invited placeholder has no name yet —
                            show the email once, wrapping in full, with
                            the invited status as the only subline. */}
                        <span className="block break-all text-base font-medium">{f.email}</span>
                        <span className="block text-[13px] text-neutral-500">invited · not signed up yet</span>
                      </>
                    ) : (
                      <>
                        <span className="block truncate text-base font-medium">{f.name}</span>
                        <span className="block truncate text-[13px] text-neutral-500">{f.email}</span>
                      </>
                    )}
                    {scopeNote && <span className="block break-words text-[13px] tabular-nums text-neutral-500">{scopeNote}</span>}
                  </span>
                </Link>
                <span className="shrink-0 text-right">
                  <span className={net > 0 ? "block whitespace-nowrap text-base font-semibold tabular-nums text-brand" : net < 0 ? "block whitespace-nowrap text-base font-semibold tabular-nums text-owe" : "block whitespace-nowrap text-base font-semibold text-neutral-400"}>
                    {net === 0 ? "settled up" : formatMoneySymbol(Math.abs(net), cur)}
                  </span>
                  {net !== 0 && <span className="block text-[13px] text-neutral-500">{net > 0 ? "owes you" : "you owe"}</span>}
                  {net === 0 && scopeRows.length > 0 && !scopeNote && (
                    <span className="block text-[13px] text-neutral-500">scopes offset</span>
                  )}
                </span>
                {/* Settle leads when any scope is nonzero (#197) — the
                    ritual makes scope choice explicit, never silently
                    settling the cross-scope total. No mobile indent:
                    four 44px actions must fit one 390px line. */}
                {/* #306: below 390px four labeled 44px actions cannot share
                    one line (362px min-content clipped Block at 360/320),
                    so they form a deterministic 2x2 grid; 390px+ keeps
                    the single row, desktop restores md:contents. */}
                <div className="col-span-2 flex flex-nowrap items-center gap-0.5 [&>*]:shrink-0 max-[389px]:grid max-[389px]:grid-cols-2 max-[389px]:gap-1.5 max-[389px]:[&>*]:min-w-0 max-[389px]:[&_button]:w-full md:contents">
                {scopeRows.length > 0 && (
                  <Link href={`/settle?person=${f.id}&back=/friends`} className={buttonClass("primary", "min-h-11 whitespace-nowrap px-2 text-[13px] max-[389px]:w-full md:min-h-0 md:px-3 md:py-1.5 md:text-xs")}>Settle</Link>
                )}
                <Link href={`/expenses/new?friend=${f.id}`} className={buttonClass("secondary", `min-h-11 whitespace-nowrap px-2 text-[13px] max-[389px]:w-full md:min-h-0 md:px-3 md:py-1.5 md:text-xs ${scopeRows.length === 0 ? "max-[389px]:col-span-2" : ""}`)}>+ Expense</Link>
                <form action={removeFriendForm}>
                  <input type="hidden" name="friendId" value={f.id} />
                  <ConfirmButton variant="ghost" className="min-h-11 px-1.5 text-[13px] text-neutral-600 hover:text-red-700 md:min-h-0 md:px-2 md:py-1.5 md:text-xs" confirmMessage={`Remove ${f.name}? ${net > 0 ? `${f.name} owes you ${formatMoney(net, cur)}. ` : net < 0 ? `You owe ${f.name} ${formatMoney(-net, cur)}. ` : "You're settled up. "}Your expenses, history, and balance stay as they are — nothing is settled or deleted — but ${f.name} leaves your friends list, and you can't split new expenses until you re-add them and they accept.`}>Remove</ConfirmButton>
                </form>
                <form action={blockUserForm}>
                  <input type="hidden" name="friendId" value={f.id} />
                  <ConfirmButton variant="ghost" className="min-h-11 px-1.5 text-[13px] text-neutral-600 hover:text-red-700 md:min-h-0 md:px-2 md:py-1.5 md:text-xs" confirmMessage={`Block ${f.name}? ${net > 0 ? `${f.name} owes you ${formatMoney(net, cur)}. ` : net < 0 ? `You owe ${f.name} ${formatMoney(-net, cur)}. ` : "You're settled up. "}Blocking ends the friendship and stops them re-adding you. Your expenses, history, and balance stay as they are — nothing is settled or deleted. You can unblock them later from this page.`}>Block</ConfirmButton>
                </form>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      {blocked.length > 0 && (
        <Card className="divide-y divide-neutral-100 p-2">
          <h2 className="px-2 pb-1 pt-2 font-semibold">Blocked</h2>
          {blocked.map((f) => (
            <div key={f.id} className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2.5 md:min-h-12 md:flex-nowrap">
              <Avatar name={f.name} seed={f.email} size="balance" />
              <div className="min-w-0 flex-1 basis-40">
                <div className="truncate text-base font-medium">{f.name}</div>
                <div className="truncate text-[13px] text-neutral-500">{f.email} · can&rsquo;t send you requests</div>
              </div>
              <form action={removeFriendForm}>
                <input type="hidden" name="friendId" value={f.id} />
                <Button type="submit" variant="secondary" className="min-h-11 px-3 text-sm md:min-h-0 md:py-1.5 md:text-xs">Unblock</Button>
              </form>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
