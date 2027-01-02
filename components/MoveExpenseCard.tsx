import { moveExpenseForm } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Card, selectClass } from "@/components/ui/ui";
import { formatMoney } from "@/lib/format";
import type { moveOptions } from "@/lib/expense-move";

/** Move an expense that is outside any group into one, or from one friend
 *  to another. Groups it cannot go to say why. */
export function MoveExpenseCard({ expenseId, options }: { expenseId: string; options: Awaited<ReturnType<typeof moveOptions>> }) {
  const { groups, people, friends, version, outsidePayments } = options;
  const open = groups.filter((g) => g.missing.length + g.waiting.length === 0);
  return (
    <Card id="move" className="p-6">
      <h2 className="mb-1 font-semibold">Move this expense</h2>
      <p className="mb-3 text-sm text-neutral-500">
        The amount, shares, items, receipts and history move with it.
        {outsidePayments && " Payments already recorded between you outside groups stay where they are, so a balance can show there until you settle it."}
      </p>
      {groups.length > 0 && (
        <form action={moveExpenseForm} className="mb-4 space-y-2">
          <input type="hidden" name="expenseId" value={expenseId} />
          <input type="hidden" name="baseVersion" value={version} />
          <label htmlFor="move-group" className="block text-sm font-medium">Into a group</label>
          <div className="flex flex-wrap items-center gap-2">
            <select id="move-group" name="groupId" required defaultValue={open[0]?.id ?? ""} className={`${selectClass} min-w-0 flex-1`}>
              {open.length === 0 && <option value="" disabled>No group has everyone on this expense</option>}
              {groups.map((g) => {
                const why = g.missing.length > 0 ? `${g.missing.join(", ")} not in this group` : g.waiting.length > 0 ? `${g.waiting.join(", ")} hasn't joined yet` : "";
                const worth = g.amountInGroupCents === null ? "" : ` (about ${formatMoney(g.amountInGroupCents, g.baseCurrency)})`;
                return <option key={g.id} value={g.id} disabled={!!why}>{g.name}{why ? ` — ${why}` : worth}</option>;
              })}
            </select>
            <SubmitButton variant="secondary" pendingLabel="Moving…" disabled={open.length === 0}>Move to group</SubmitButton>
          </div>
          <p className="text-[13px] text-neutral-500">Everyone in the group will be able to see it.</p>
        </form>
      )}
      {people.length > 0 && friends.length > 0 && (
        <form action={moveExpenseForm} className="space-y-2">
          <input type="hidden" name="expenseId" value={expenseId} />
          <input type="hidden" name="baseVersion" value={version} />
          <p className="text-sm font-medium">To another friend</p>
          <div className="flex flex-wrap items-center gap-2">
            <select name="fromUserId" aria-label="From" className={selectClass}>
              {people.map((p) => <option key={p.id} value={p.id}>From {p.name}</option>)}
            </select>
            <select name="toUserId" aria-label="To" className={selectClass}>
              {friends.map((f) => <option key={f.id} value={f.id}>To {f.name}{f.pending ? " (request pending)" : ""}</option>)}
            </select>
            <SubmitButton variant="secondary" pendingLabel="Moving…">Move to friend</SubmitButton>
          </div>
          <p className="text-[13px] text-neutral-500">The friend takes over exactly that person&rsquo;s part, and what they paid.</p>
        </form>
      )}
      {groups.length === 0 && (people.length === 0 || friends.length === 0) && (
        <p className="text-sm text-neutral-500">Create a group with the people on this expense, and you can move it there.</p>
      )}
    </Card>
  );
}
