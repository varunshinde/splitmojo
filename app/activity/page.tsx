import Link from "next/link";
import { CoinDisc } from "@/components/Coins";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { openTo } from "@/lib/expense-access";
import { getMyRecentActivityRecords } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import { Avatar } from "@/components/Avatar";
import { buttonClass, Card } from "@/components/ui/ui";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { LocalDate } from "@/components/LocalDate";
import { ActivityBoundaryScroll } from "@/components/ActivityBoundaryScroll";
export const dynamic = "force-dynamic";

// Global activity feed: every expense and settlement the session user is
// part of, newest first. Derived directly from my own records, so it can
// never leak anyone else's activity.
const PAGE_SIZE = 100;
const MAX_SHOW = 1000;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const me = await requireUser();
  // #276: history is reachable in bounded steps instead of silently
  // ending at 100. `show` is clamped to whole pages up to MAX_SHOW;
  // each source fetches one extra record so "older entries exist" is
  // measured, never guessed from a full page.
  const requested = Number((await searchParams).show);
  const show = Number.isFinite(requested)
    ? Math.min(MAX_SHOW, Math.max(PAGE_SIZE, Math.ceil(requested / PAGE_SIZE) * PAGE_SIZE))
    : PAGE_SIZE;
  const [{ expenses, settlements }, declineRows, expenseEventRows] = await Promise.all([
    getMyRecentActivityRecords(me.id, show + 1),
    prisma.activity.findMany({
      where: { type: "friend_request_declined", OR: [{ subjectId: me.id }, { userId: me.id }] },
      orderBy: { createdAt: "desc" },
      take: show + 1,
    }),
    // #352: deleted expenses leave normal lists; deletion/restore is
    // recorded here instead, scoped to participants/payer/actor/group.
    prisma.activity.findMany({
      where: {
        type: { in: ["expense_voided", "expense_restored"] },
        OR: [
          { userId: me.id },
          { subjectId: me.id },
          { data: { path: ["participantIds"], array_contains: me.id } },
          { group: { members: { some: { userId: me.id, status: "MEMBER" } } } },
        ],
        AND: [openTo(me.id)],
      },
      orderBy: { createdAt: "desc" },
      take: show + 1,
    }).catch(() => []),
  ]);
  // Resolve the other party's current display name for each decline note.
  const otherIds = [...new Set([
    ...declineRows.map((r) => (r.subjectId === me.id ? r.userId : r.subjectId)),
    ...expenseEventRows.map((r) => r.userId),
  ].filter(Boolean) as string[])];
  const otherUsers = otherIds.length
    ? await prisma.user.findMany({ where: { id: { in: otherIds } }, select: { id: true, name: true, email: true } })
    : [];
  const nameOf = new Map(otherUsers.map((u) => [u.id, u]));
  type ExpenseItem = (typeof expenses)[number];
  type SettlementItem = (typeof settlements)[number];
  type DeclineItem = { id: string; createdAt: Date; otherId: string | null; iAmRequester: boolean };
  type ExpenseEventItem = { id: string; createdAt: Date; type: string; actorId: string | null; description: string; expenseId: string | null; amountInCents: number | null; currency: string };
  type FeedItem =
    | { at: Date; key: string; kind: "expense"; expense: ExpenseItem }
    | { at: Date; key: string; kind: "settlement"; settlement: SettlementItem }
    | { at: Date; key: string; kind: "decline"; decline: DeclineItem }
    | { at: Date; key: string; kind: "expense-event"; event: ExpenseEventItem };
  const feed: FeedItem[] = [
    ...expenses.map((e): FeedItem => ({ at: e.createdAt, key: `e-${e.id}`, kind: "expense", expense: e })),
    ...settlements.map((s): FeedItem => ({ at: s.createdAt, key: `s-${s.id}`, kind: "settlement", settlement: s })),
    ...expenseEventRows.map((r): FeedItem => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      return {
        at: r.createdAt, key: `x-${r.id}`, kind: "expense-event",
        event: {
          id: r.id, createdAt: r.createdAt, type: r.type, actorId: r.userId,
          description: String(d.description ?? "an expense"),
          expenseId: typeof d.expenseId === "string" ? d.expenseId : null,
          amountInCents: typeof d.amountInCents === "number" ? d.amountInCents : null,
          currency: typeof d.currency === "string" ? d.currency : me.defaultCurrency,
        },
      };
    }),
    ...declineRows.map((r): FeedItem => ({
      at: r.createdAt,
      key: `d-${r.id}`,
      kind: "decline",
      decline: { id: r.id, createdAt: r.createdAt, otherId: r.subjectId === me.id ? r.userId : r.subjectId, iAmRequester: r.subjectId === me.id },
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const hasOlder = feed.length > show;
  const visible = feed.slice(0, show);
  // Anchor target for "Show older": the last row already on screen, so
  // the longer page lands at the boundary instead of the top.
  const boundaryKey = visible[visible.length - 1]?.key;

  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <h1 className="text-2xl font-bold">Activity</h1>
      <ActivityBoundaryScroll />
      {visible.length === 0 ? (
        <div className="flex items-center gap-4 rounded-2xl bg-white px-4 py-4">
          <CoinDisc fraction={null} size={46} ariaLabel="Settled coin: no activity yet." />
          <div>
            <p className="text-sm text-neutral-500">No activity yet. Add an expense to start your first coin.</p>
            <Link href="/expenses/new" className={buttonClass("primary", "mt-2")}>Add an expense</Link>
          </div>
        </div>
      ) : (
        <Card className="divide-y divide-neutral-100 p-2">
          {visible.map((item) => item.kind === "expense" ? (
            <div key={item.key} id={`activity-${item.key}`} className="flex min-h-[52px] scroll-mt-24 items-start gap-x-3 px-2 py-2.5 md:min-h-12">
              <Avatar name={item.expense.paidBy.name} seed={item.expense.paidBy.email} size="balance" />
              {/* #167: Activity is history — titles and subtitles wrap
                  instead of truncating the description and split
                  partners away on a phone. */}
              <div className="min-w-0 flex-1">
                <div className="break-words text-base font-medium">
                  <Link href={`/expenses/${item.expense.id}/edit`} className="rounded hover:text-brand-dark hover:underline" aria-label={`Open expense “${item.expense.description}”, ${formatMoney(item.expense.amountInCents, item.expense.currency)}`}>
                    {item.expense.paidById === me.id ? "You" : item.expense.paidBy.name} paid for “{item.expense.description}”
                  </Link>
                  {item.expense.group && <span className="ml-2 inline-block rounded bg-brand-light px-1.5 py-0.5 align-middle text-xs font-medium text-brand-dark">{item.expense.group.name}</span>}
                </div>
                <div className="break-words text-[13px] text-neutral-500">{item.expense.date.toISOString().slice(0, 10)}{` · split with ${item.expense.splits.map((s) => (s.userId === me.id ? "you" : s.user.name)).join(", ")} · ${(() => { const mine = item.expense.splits.find((x) => x.userId === me.id); return mine ? `your share ${formatMoney(mine.amountOwedInCents, item.expense.currency)}` : "not split with you"; })()}`}</div>
              </div>
              {/* Amount stays flush-right in one column (#107); the
                  edit/receipt actions sit under it (#167) instead of
                  on their own line under the subtitle. */}
              <div className="flex shrink-0 flex-col items-end">
                <span data-activity-amount className="whitespace-nowrap text-base font-semibold tabular-nums">{formatMoney(item.expense.amountInCents, item.expense.currency)}</span>
                <span data-activity-amount-label className="text-[11px] leading-tight text-neutral-400">expense total</span>
                <div className="-mr-2 flex items-center">
                  {item.expense.receiptId && <Link className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand hover:underline md:min-h-9" href={`/receipts/${item.expense.id}`}>Receipt</Link>}
                  <Link className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand hover:underline md:min-h-9" href={`/receipts/${item.expense.id}#add-tip`}>Add tip</Link>
                  <EditExpenseLink expenseId={item.expense.id} label={`${item.expense.description}, ${formatMoney(item.expense.amountInCents, item.expense.currency)}`} />
                </div>
              </div>
            </div>
          ) : item.kind === "expense-event" ? (
            <div key={item.key} id={`activity-${item.key}`} className="flex min-h-[52px] scroll-mt-24 items-center gap-x-3 px-2 py-2.5 md:min-h-12">
              <Avatar name={item.event.actorId === me.id ? me.name : nameOf.get(item.event.actorId ?? "")?.name ?? "Former user"} seed={item.event.actorId === me.id ? me.email : nameOf.get(item.event.actorId ?? "")?.email} size="balance" />
              <div className="min-w-0 flex-1">
                <div className="break-words text-base font-medium">
                  {item.event.expenseId ? (
                    <Link href={`/expenses/${item.event.expenseId}/edit`} className="rounded hover:text-brand-dark hover:underline">
                      {item.event.actorId === me.id ? "You" : nameOf.get(item.event.actorId ?? "")?.name ?? "Someone"} {item.event.type === "expense_restored" ? "restored" : "deleted"} “{item.event.description}”
                    </Link>
                  ) : (
                    <>{item.event.actorId === me.id ? "You" : nameOf.get(item.event.actorId ?? "")?.name ?? "Someone"} {item.event.type === "expense_restored" ? "restored" : "deleted"} “{item.event.description}”</>
                  )}
                </div>
                <div className="break-words text-[13px] text-neutral-500">
                  <LocalDate iso={item.event.createdAt.toISOString()} /> · {item.event.type === "expense_restored" ? "expense counts again" : "expense deleted — doesn't count"}{item.event.amountInCents !== null ? ` · ${formatMoney(item.event.amountInCents, item.event.currency)}` : ""}
                </div>
              </div>
            </div>
          ) : item.kind === "decline" ? (
            <div key={item.key} id={`activity-${item.key}`} className="flex min-h-[52px] scroll-mt-24 items-center gap-x-3 px-2 py-2.5 md:min-h-12">
              <Avatar name={nameOf.get(item.decline.otherId ?? "")?.name ?? "Former user"} seed={nameOf.get(item.decline.otherId ?? "")?.email} size="balance" />
              <div className="min-w-0 flex-1">
                <div className="break-words text-base font-medium">
                  {item.decline.iAmRequester
                    ? <>{nameOf.get(item.decline.otherId ?? "")?.name ?? "A user"} declined your friend request</>
                    : <>You declined a friend request from {nameOf.get(item.decline.otherId ?? "")?.name ?? "a user"}</>}
                </div>
                <div className="break-words text-[13px] text-neutral-500">
                  <LocalDate iso={item.decline.createdAt.toISOString()} /> · friend request
                  {item.decline.iAmRequester && " · expenses you already split together are unchanged"}
                </div>
              </div>
            </div>
          ) : (
            <div key={item.key} id={`activity-${item.key}`} className="flex min-h-[52px] scroll-mt-24 items-start gap-x-3 px-2 py-2.5 md:min-h-12">
              <Avatar name={item.settlement.fromUser.name} seed={item.settlement.fromUser.email} size="balance" />
              <div className="min-w-0 flex-1">
                <div className="break-words text-base font-medium">
                  <Link
                    href={item.settlement.groupId ? `/groups/${item.settlement.groupId}?tab=balances` : `/friends/${item.settlement.fromUserId === me.id ? item.settlement.toUserId : item.settlement.fromUserId}`}
                    className="rounded hover:text-brand-dark hover:underline"
                  >
                    {item.settlement.fromUserId === me.id ? "You" : item.settlement.fromUser.name} paid {item.settlement.toUserId === me.id ? "you" : item.settlement.toUser.name}
                  </Link>
                  {item.settlement.group && <span className="ml-2 inline-block rounded bg-neutral-100 px-1.5 py-0.5 align-middle text-xs font-medium text-neutral-600">{item.settlement.group.name}</span>}
                  {/* #166: same status badges as the friend/group
                      ledgers — pending/voided must never read as
                      confirmed money movement. */}
                  {item.settlement.status === "PENDING" && <span className="ml-2 inline-block whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 align-middle text-xs font-semibold text-amber-800">Pending confirmation</span>}
                  {item.settlement.status === "VOIDED" && <span className="ml-2 inline-block whitespace-nowrap rounded bg-neutral-100 px-1.5 py-0.5 align-middle text-xs font-semibold text-neutral-500">Voided</span>}
                  {item.settlement.status === "VOID_REQUESTED" && <span className="ml-2 inline-block whitespace-nowrap rounded bg-red-50 px-1.5 py-0.5 align-middle text-xs font-semibold text-red-700">Void requested</span>}
                </div>
                <div className="break-words text-[13px] text-neutral-500">
                  <LocalDate iso={item.settlement.createdAt.toISOString()} /> · settlement
                  {item.settlement.status === "PENDING" && " · doesn't count until confirmed"}
                  {item.settlement.status === "VOIDED" && " · voided — doesn't count"}
                  {item.settlement.status === "VOID_REQUESTED" && " · still counts until the other person agrees to void it"}
                  {item.settlement.status === "PENDING" && item.settlement.recordedById !== me.id && (
                    <span className="block">
                      <Link
                        className="inline-flex min-h-11 items-center font-semibold text-brand hover:underline md:min-h-9"
                        href={item.settlement.groupId ? `/groups/${item.settlement.groupId}?tab=balances` : `/friends/${item.settlement.fromUserId === me.id ? item.settlement.toUserId : item.settlement.fromUserId}`}
                      >
                        Confirm or reject {formatMoney(item.settlement.amountInCents, item.settlement.currency)} from {item.settlement.fromUser.name}
                      </Link>
                    </span>
                  )}
                </div>
              </div>
              <span className="flex shrink-0 flex-col items-end">
                <span data-activity-amount className={item.settlement.status === "VOIDED" ? "whitespace-nowrap text-base font-semibold tabular-nums text-neutral-400 line-through" : "whitespace-nowrap text-base font-semibold tabular-nums text-neutral-600"}>{formatMoney(item.settlement.amountInCents, item.settlement.currency)}</span>
                <span data-activity-amount-label className="text-[11px] leading-tight text-neutral-400">settlement</span>
              </span>
            </div>
          ))}
        </Card>
      )}
      {visible.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2">
          <p className="text-sm text-neutral-500" data-activity-footer>
            {hasOlder
              ? show >= MAX_SHOW
                ? `Showing your latest ${visible.length} entries. Older entries exist but aren't shown here.`
                : `Showing your latest ${visible.length} entries.`
              : visible.length > PAGE_SIZE || show > PAGE_SIZE
                ? `Showing all ${visible.length} entries — you've reached the start of your history.`
                : `Showing all ${visible.length} ${visible.length === 1 ? "entry" : "entries"}.`}
          </p>
          {hasOlder && show < MAX_SHOW && (
            <a
              href={`/activity?show=${show + PAGE_SIZE}#activity-${boundaryKey}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-ink hover:bg-neutral-50 md:min-h-9"
            >
              Show older entries
            </a>
          )}
        </div>
      )}
    </div>
  );
}
