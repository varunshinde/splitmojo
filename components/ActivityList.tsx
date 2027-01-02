import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { LocalDate } from "@/components/LocalDate";
import type { FeedItem } from "@/lib/activity-feed";
import { formatMoney } from "@/lib/format";

// The feed's rows, the same on the Activity page and in a group's
// Activity tab. Only the group's name is left out inside that group.

const titleLink = "rounded hover:text-brand-dark hover:underline";
const action = "inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand hover:underline md:min-h-9";

export function ActivityList({ items, meId, inGroup = false }: { items: FeedItem[]; meId: string; inGroup?: boolean }) {
  return items.map((item) => (
    <div key={item.key} id={`activity-${item.key}`} className="flex min-h-[52px] scroll-mt-24 items-start gap-x-3 px-2 py-2.5 md:min-h-12">
      <Face item={item} meId={meId} />
      {/* #167: Activity is history — titles and subtitles wrap instead
          of truncating the description and split partners away on a
          phone. */}
      <div className="min-w-0 flex-1">
        <div className="break-words text-base font-medium">
          <Title item={item} meId={meId} />
          {!inGroup && item.group && <span className="ml-2 inline-block rounded bg-brand-light px-1.5 py-0.5 align-middle text-xs font-medium text-brand-dark">{item.group.name}</span>}
          {item.type === "settlement" && <SettlementBadge status={item.data.status} />}
        </div>
        <div className="break-words text-[13px] text-neutral-500"><Detail item={item} meId={meId} /></div>
      </div>
      <Amount item={item} />
    </div>
  ));
}

function Face({ item, meId }: { item: FeedItem; meId: string }) {
  // The other side of a friend request leads its row.
  const who = item.type === "friend_request_declined" && item.actor?.id === meId ? item.subject : item.actor;
  return <Avatar name={who?.name ?? "Former user"} seed={who?.email} size="balance" />;
}

/** Where a payment is confirmed or looked at. */
const ledgerHref = (item: FeedItem, meId: string) =>
  item.group ? `/groups/${item.group.id}?tab=balances` : `/friends/${(item.actor?.id === meId ? item.subject : item.actor)?.id}`;

function Title({ item, meId }: { item: FeedItem; meId: string }) {
  if (item.type === "event") {
    return item.data.expenseId && item.data.mine
      ? <Link href={`/expenses/${item.data.expenseId}/edit`} className={titleLink}>{item.message}</Link>
      : item.message;
  }
  if (item.type === "expense") {
    // The expense page is for the people on it; the rest of a group
    // reads the row.
    return item.data.mine
      ? <Link href={`/expenses/${item.data.expenseId}/edit`} className={titleLink} aria-label={`Open expense “${item.data.description}”, ${formatMoney(item.data.amountCents, item.data.currency)}`}>{item.message}</Link>
      : item.message;
  }
  if (item.type === "settlement") return <Link href={ledgerHref(item, meId)} className={titleLink}>{item.message}</Link>;
  return item.message;
}

/** #166: the same status badges as the friend and group ledgers, so
 *  pending or voided never reads as confirmed money movement. */
function SettlementBadge({ status }: { status: string }) {
  const badge = "ml-2 inline-block whitespace-nowrap rounded px-1.5 py-0.5 align-middle text-xs font-semibold";
  if (status === "PENDING") return <span className={`${badge} bg-amber-100 text-amber-800`}>Pending confirmation</span>;
  if (status === "VOIDED") return <span className={`${badge} bg-neutral-100 text-neutral-500`}>Voided</span>;
  if (status === "VOID_REQUESTED") return <span className={`${badge} bg-red-50 text-red-700`}>Void requested</span>;
  return null;
}

function Detail({ item, meId }: { item: FeedItem; meId: string }) {
  const when = <LocalDate iso={item.at.toISOString()} />;
  if (item.type === "event") {
    const { deleted } = item.data;
    return <>{when}{deleted === true && " · expense deleted — doesn't count"}{deleted === false && " · expense counts again"}</>;
  }
  if (item.type === "expense") {
    const { date, participants, myShareCents, currency } = item.data;
    const people = participants.map((p) => (p.id === meId ? "you" : p.name)).join(", ");
    return `${date} · split with ${people} · ${myShareCents === null ? "not split with you" : `your share ${formatMoney(myShareCents, currency)}`}`;
  }
  if (item.type === "settlement") {
    const { status, recordedById, amountCents, currency } = item.data;
    const mine = item.actor?.id === meId || item.subject?.id === meId;
    return (
      <>
        {when} · settlement
        {status === "PENDING" && " · doesn't count until confirmed"}
        {status === "VOIDED" && " · voided — doesn't count"}
        {status === "VOID_REQUESTED" && " · still counts until the other person agrees to void it"}
        {status === "PENDING" && mine && recordedById !== meId && (
          <span className="block">
            <Link className="inline-flex min-h-11 items-center font-semibold text-brand hover:underline md:min-h-9" href={ledgerHref(item, meId)}>
              Confirm or reject {formatMoney(amountCents, currency)} from {item.actor?.name}
            </Link>
          </span>
        )}
      </>
    );
  }
  return <>{when} · friend request{!item.data.declinedByMe && " · expenses you already split together are unchanged"}</>;
}

/** Amounts stay flush right in one column (#107); an expense's edit and
 *  receipt actions sit under its amount (#167). */
function Amount({ item }: { item: FeedItem }) {
  if (item.type === "friend_request_declined") return null;
  const { amountCents, currency } = item.data;
  if (amountCents === null || currency === null) return null;
  const off = item.type === "settlement" && item.data.status === "VOIDED";
  return (
    <div className="flex shrink-0 flex-col items-end">
      <span data-activity-amount className={`whitespace-nowrap text-base font-semibold tabular-nums ${off ? "text-neutral-400 line-through" : item.type === "settlement" ? "text-neutral-600" : "text-ink"}`}>{formatMoney(amountCents, currency)}</span>
      <span data-activity-amount-label className="text-[11px] leading-tight text-neutral-400">{item.type === "settlement" ? "settlement" : "expense total"}</span>
      {item.type === "expense" && item.data.mine && (
        <div className="-mr-2 flex items-center">
          {item.data.hasReceipt && <Link className={action} href={`/receipts/${item.id}`}>Receipt</Link>}
          <Link className={action} href={`/receipts/${item.id}#add-tip`}>Add tip</Link>
          <EditExpenseLink expenseId={item.id} label={`${item.data.description}, ${formatMoney(item.data.amountCents, item.data.currency)}`} />
        </div>
      )}
    </div>
  );
}

// #276: history is reachable in bounded steps instead of silently ending
// at 100.
const PAGE_SIZE = 100;
const MAX_SHOW = 1000;

/** `?show=` clamped to whole pages. */
export function parseShow(raw: string | undefined): number {
  const requested = Number(raw);
  return Number.isFinite(requested) ? Math.min(MAX_SHOW, Math.max(PAGE_SIZE, Math.ceil(requested / PAGE_SIZE) * PAGE_SIZE)) : PAGE_SIZE;
}

/** How much is shown, and the next step back. `olderHref` ends where a
 *  number can follow. */
export function ActivityFooter({ items, show, hasOlder, olderHref }: { items: FeedItem[]; show: number; hasOlder: boolean; olderHref: string }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2">
      <p className="text-sm text-neutral-500" data-activity-footer>
        {hasOlder
          ? show >= MAX_SHOW
            ? `Showing your latest ${items.length} entries. Older entries exist but aren't shown here.`
            : `Showing your latest ${items.length} entries.`
          : show > PAGE_SIZE
            ? `Showing all ${items.length} entries — you've reached the start of your history.`
            : `Showing all ${items.length} ${items.length === 1 ? "entry" : "entries"}.`}
      </p>
      {hasOlder && show < MAX_SHOW && (
        // The last row already on screen is the anchor, so the longer page
        // lands at the boundary instead of the top.
        <a
          href={`${olderHref}${show + PAGE_SIZE}#activity-${items[items.length - 1].key}`}
          className="inline-flex min-h-11 items-center rounded-lg border border-neutral-300 bg-white px-4 text-sm font-semibold text-ink hover:bg-neutral-50 md:min-h-9"
        >
          Show older entries
        </a>
      )}
    </div>
  );
}
