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
  // A friend/group link that no longer resolves must say so (#227):
  // silently opening the blank form invites a solo or wrong-scope save.
  // One generic line per invalid param, no id echoed, no distinction
  // between deleted and not-yours.
  const badFriendLink = !!sp.friend && !friends.some((f) => f.id === sp.friend);
  const badGroupLink = !!sp.group && !groups.some((g) => g.id === sp.group);
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Add an expense</h1>
      {flashText(sp.error, "error") && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{flashText(sp.error, "error")}</div>}
      {(badFriendLink || badGroupLink) && (
        <div role="status" className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          {badFriendLink && badGroupLink
            ? "Those friend and group links are no longer valid. Pick who this expense is for below."
            : badFriendLink
              ? "That friend link is no longer valid. Pick who this expense is for below."
              : "That group link is no longer valid. Pick who this expense is for below."}
        </div>
      )}
      <Card className="p-5">
        <AddExpenseForm
          me={{ id: me.id, name: me.name, email: me.email, defaultCurrency: me.defaultCurrency }}
          friends={friends.map((f) => ({ id: f.id, name: f.name, email: f.email, isPlaceholder: f.isPlaceholder, pending: f.pending }))}
          groups={groups.map((g) => ({
            id: g.id, name: g.name, baseCurrency: g.baseCurrency,
            members: g.members.filter((m) => m.status === "MEMBER").map((m) => ({ id: m.user.id, name: m.user.name, email: m.user.email, isPlaceholder: m.user.isPlaceholder })),
          }))}
          preselectedFriendId={sp.friend && friends.some((f) => f.id === sp.friend) ? sp.friend : undefined}
          preselectedGroupId={sp.group && groups.some((g) => g.id === sp.group) ? sp.group : undefined}
        />
      </Card>
    </div>
  );
}
