import { requireUser } from "@/lib/auth";
import { flashText } from "@/lib/flash";
import { getMyGroupSummaries, getShareableFriends } from "@/lib/data";
import { AddExpenseForm } from "@/components/AddExpenseForm";
import { Card } from "@/components/ui/ui";
export const dynamic = "force-dynamic";

export default async function NewExpensePage({ searchParams }: { searchParams: Promise<{ friend?: string; group?: string; error?: string }> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const [shareable, groups] = await Promise.all([getShareableFriends(me.id), getMyGroupSummaries(me.id)]);
  const friends = shareable.map((s) => ({ ...s.user, pending: s.pending }));
  const friendLinkBroken = Boolean(sp.friend) && !friends.some((f) => f.id === sp.friend);
  const groupLinkBroken = Boolean(sp.group) && !groups.some((g) => g.id === sp.group);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Add an expense</h1>
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      {(friendLinkBroken || groupLinkBroken) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          That {friendLinkBroken && groupLinkBroken ? "friend and group link" : friendLinkBroken ? "friend link" : "group link"} could not be applied — it may no longer be available. Choose who this expense is for below.
        </div>
      )}
      <Card className="p-5">
        <AddExpenseForm
          me={{ id: me.id, name: me.name, email: me.email, defaultCurrency: me.defaultCurrency }}
          friends={friends.map((f) => ({ id: f.id, name: f.name, email: f.email, isPlaceholder: f.isPlaceholder, pending: f.pending }))}
          groups={groups.map((g) => ({
            id: g.id, name: g.name, baseCurrency: g.baseCurrency,
            // Invited people can be split with before they accept.
            members: g.members.filter((m) => m.status === "MEMBER" || m.status === "INVITED").map((m) => ({
              id: m.user.id, name: m.user.name, email: m.user.email, invited: m.status === "INVITED",
            })),
          }))}
          preselectedFriendId={sp.friend && friends.some((f) => f.id === sp.friend) ? sp.friend : undefined}
          preselectedGroupId={sp.group && groups.some((g) => g.id === sp.group) ? sp.group : undefined}
        />
      </Card>
    </div>
  );
}
