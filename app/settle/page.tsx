import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { findFriendship, getMyExpenses, getMySettlements } from "@/lib/data";
import { pairwiseNets } from "@/lib/balances";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { formatMoney } from "@/lib/format";
import { safeBackPath } from "@/lib/validate";
import { Avatar } from "@/components/Avatar";
import { buttonClass, Card } from "@/components/ui/ui";
import { SettleRitual } from "@/components/SettleRitual";
export const dynamic = "force-dynamic";

// Settle up. Without parameters: one row per counterparty with an
// outstanding balance; tapping a row opens the settle ritual for that
// person. With ?person=<id> (from the dashboard, a friend page, group
// settle plan, or search): the ritual itself — avatars, dotted arrow,
// plain sentence, editable amount, one literal primary button.
// Group context adds ?group=<id>&amountCents=<n>&youPay=1|0 from the
// group's settle plan; membership is re-validated here and again in
// the recording action. Recording starts PENDING either way.
export default async function SettlePage({
  searchParams,
}: {
  searchParams: Promise<{ person?: string; group?: string; amountCents?: string; youPay?: string; back?: string }>;
}) {
  const me = await requireUser();
  const sp = await searchParams;
  const cur = me.defaultCurrency;
  const [expensesRaw, settlementsRaw] = await Promise.all([getMyExpenses(me.id), getMySettlements(me.id)]);
  const nets = pairwiseNets(
    me.id,
    expensesRaw.map((e) => expenseToCurrency(e, cur)),
    settlementsRaw.map((s) => settlementToCurrency(s, cur)),
  );
  const userById = new Map<string, { name: string; email: string }>();
  for (const e of expensesRaw) {
    userById.set(e.paidBy.id, e.paidBy);
    for (const s of e.splits) userById.set(s.user.id, s.user);
  }
  for (const s of settlementsRaw) {
    userById.set(s.fromUser.id, s.fromUser);
    userById.set(s.toUser.id, s.toUser);
  }
  const rows = [...nets.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const back = sp.back ? safeBackPath(sp.back) : null;

  // --- Preselected person: the ritual -------------------------------------
  const personId = sp.person && sp.person !== me.id ? sp.person : null;
  if (personId) {
    // Group context: validate membership for both parties before
    // trusting the suggested amount/direction from the settle plan.
    if (sp.group) {
      const group = await prisma.group.findFirst({
        where: { id: sp.group, members: { some: { userId: me.id, status: "MEMBER" } } },
        include: { members: { where: { status: "MEMBER" }, include: { user: true } } },
      }).catch(() => null);
      const other = group?.members.find((m) => m.userId === personId)?.user;
      const amountCents = Number.parseInt(sp.amountCents ?? "", 10);
      if (group && other && Number.isInteger(amountCents) && amountCents > 0) {
        return (
          <div className="mx-auto max-w-xl space-y-4">
            <Link href={back ?? `/groups/${group.id}?tab=balances`} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">
              ← Back to {group.name}
            </Link>
            <h1 className="text-2xl font-bold">Settle up in {group.name}</h1>
            <Card className="px-5 py-6">
              <SettleRitual
                meId={me.id}
                meName={me.name}
                meEmail={me.email}
                otherId={other.id}
                otherName={other.name}
                otherEmail={other.email}
                youPay={sp.youPay === "1"}
                balanceCents={amountCents}
                currency={group.baseCurrency}
                groupId={group.id}
                groupName={group.name}
                back={back ?? `/groups/${group.id}?tab=balances`}
              />
            </Card>
          </div>
        );
      }
      // Invalid group context falls through to the friend-level ritual.
    }

    const net = nets.get(personId) ?? 0;
    let other = userById.get(personId);
    if (!other) {
      // No shared balance history: only name the person if they are
      // actually my friend (never reveal arbitrary users by id).
      const friendship = await findFriendship(me.id, personId).catch(() => null);
      if (friendship && friendship.status !== "BLOCKED") {
        const u = await prisma.user.findUnique({ where: { id: personId }, select: { name: true, email: true } });
        if (u) other = u;
      }
    }
    if (other) {
      return (
        <div className="mx-auto max-w-xl space-y-4">
          <Link href={back ?? "/settle"} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0">
            ← {back ? "Back" : "All balances"}
          </Link>
          <h1 className="text-2xl font-bold">Settle up with {other.name}</h1>
          {net === 0 ? (
            <Card className="px-5 py-6 text-center">
              <div className="flex justify-center">
                <Avatar name={other.name} seed={other.email} size="xl" />
              </div>
              <p className="mt-3 text-lg font-semibold">You&rsquo;re settled up with {other.name}</p>
              <p className="mt-1 text-sm text-neutral-500">No outstanding balance between you two.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Link href={`/friends/${personId}`} className={buttonClass("secondary")}>View history</Link>
                <Link href={`/expenses/new?friend=${personId}`} className={buttonClass()}>+ Add expense</Link>
              </div>
            </Card>
          ) : (
            <Card className="px-5 py-6">
              <SettleRitual
                meId={me.id}
                meName={me.name}
                meEmail={me.email}
                otherId={personId}
                otherName={other.name}
                otherEmail={other.email}
                youPay={net < 0}
                balanceCents={Math.abs(net)}
                currency={cur}
                back={back ?? `/friends/${personId}`}
              />
            </Card>
          )}
        </div>
      );
    }
  }

  // --- Chooser: every outstanding balance ---------------------------------
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settle up</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Pick a person to record a payment made outside the app. They confirm it before balances move.
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">You&rsquo;re all settled up.</p>
      ) : (
        <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
          {rows.map(([otherId, net]) => {
            const u = userById.get(otherId);
            if (!u) return null;
            return (
              <Link
                key={otherId}
                href={`/settle?person=${otherId}`}
                className="flex min-h-[64px] items-center gap-3 rounded-xl px-2 py-3 transition duration-150 hover:bg-neutral-50 active:scale-[0.99]"
              >
                <Avatar name={u.name} seed={u.email} size="balance" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium text-ink">{u.name}</span>
                  <span className="block text-[13px] text-neutral-500">
                    {net > 0 ? `${u.name} owes you` : `You owe ${u.name}`}
                  </span>
                </span>
                <span className={net > 0 ? "shrink-0 text-base font-semibold tabular-nums text-brand" : "shrink-0 text-base font-semibold tabular-nums text-owe"}>
                  {formatMoney(Math.abs(net), cur)}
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
