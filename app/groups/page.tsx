import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getFriends, getMyGroups } from "@/lib/data";
import { myNet } from "@/lib/balances";
import { expenseToCurrency, settlementToCurrency } from "@/lib/convert";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { Card } from "@/components/ui/ui";
import { flashText } from "@/lib/flash";
import { CreateGroupForm } from "@/components/GroupInviteForms";
export const dynamic = "force-dynamic";

const GROUP_TYPES = [
  { value: "trip", label: "Trip" },
  { value: "house", label: "House" },
  { value: "apartment", label: "Apartment" },
  { value: "couple", label: "Couple" },
  { value: "other", label: "Other" },
];

export default async function GroupsPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const sp = await searchParams;
  const me = await requireUser();
  const [groups, friends] = await Promise.all([getMyGroups(me.id), getFriends(me.id)]);
  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <h1 className="text-2xl font-bold">Groups</h1>
      {flashText(sp.notice, "notice") && <div className="rounded-xl border border-brand/30 bg-brand-light px-3 py-2 text-sm text-brand-dark">{flashText(sp.notice, "notice")}</div>}
      {groups.length === 0 ? (
        <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">No groups yet. Create one below.</p>
      ) : (
        <div className="divide-y divide-neutral-100 rounded-2xl bg-white px-2">
          {groups.map((g) => {
            const net = myNet(me.id, g.expenses.map((e) => expenseToCurrency(e, g.baseCurrency)), g.settlements.map((x) => settlementToCurrency(x, g.baseCurrency)));
            return (
              <Link key={g.id} href={`/groups/${g.id}`} className="flex min-h-[52px] items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-neutral-50 md:min-h-12">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light text-sm font-bold text-brand-dark">{g.name.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-base font-medium">{g.name}</span>
                  <span className="block break-words text-[13px] text-neutral-500">
                    {GROUP_TYPES.find((t) => t.value === g.type)?.label ?? g.type} · {g.members.filter((m) => m.status === "MEMBER").length} member{g.members.filter((m) => m.status === "MEMBER").length === 1 ? "" : "s"}{g.members.some((m) => m.status === "INVITED") ? ` · ${g.members.filter((m) => m.status === "INVITED").length} invited` : ""} · {g.expenses.length} expense{g.expenses.length === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={net > 0 ? "block text-base font-semibold tabular-nums text-brand" : net < 0 ? "block text-base font-semibold tabular-nums text-owe" : "block text-base font-semibold text-neutral-400"}>
                    {net === 0 ? "settled up" : formatMoneySymbol(Math.abs(net), g.baseCurrency)}
                  </span>
                  {net !== 0 && <span className="block text-[13px] text-neutral-500">{net > 0 ? "you are owed" : "you owe"}</span>}
                </span>
                <span aria-hidden="true" className="text-neutral-300">›</span>
              </Link>
            );
          })}
        </div>
      )}

      <Card>
        <h2 className="mb-4 text-lg font-semibold">Create a group</h2>
        <CreateGroupForm friends={friends.map((friend) => ({ id: friend.id, name: friend.name, email: friend.email, isPlaceholder: friend.isPlaceholder }))} />
      </Card>
    </div>
  );
}
