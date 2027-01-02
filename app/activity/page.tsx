import Link from "next/link";
import { CoinDisc } from "@/components/Coins";
import { requireUser } from "@/lib/auth";
import { getActivityFeed } from "@/lib/activity-feed";
import { ActivityFooter, ActivityList, parseShow } from "@/components/ActivityList";
import { buttonClass, Card } from "@/components/ui/ui";
import { ActivityBoundaryScroll } from "@/components/ActivityBoundaryScroll";
export const dynamic = "force-dynamic";

// Global activity feed, newest first: everything the session user is part
// of and everything in their groups (lib/activity-feed.ts).
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const me = await requireUser();
  const show = parseShow((await searchParams).show);
  const { items, hasOlder } = await getActivityFeed(me, { take: show });

  return (
    <div className="mx-auto max-w-[60rem] space-y-6">
      <h1 className="text-2xl font-bold">Activity</h1>
      <ActivityBoundaryScroll />
      {items.length === 0 ? (
        <div className="flex items-center gap-4 rounded-2xl bg-white px-4 py-4">
          <CoinDisc fraction={null} size={46} ariaLabel="Settled coin: no activity yet." />
          <div>
            <p className="text-sm text-neutral-500">No activity yet. Add an expense to start your first coin.</p>
            <Link href="/expenses/new" className={buttonClass("primary", "mt-2")}>Add an expense</Link>
          </div>
        </div>
      ) : (
        <Card className="divide-y divide-neutral-100 p-2">
          <ActivityList items={items} meId={me.id} />
        </Card>
      )}
      <ActivityFooter items={items} show={show} hasOlder={hasOlder} olderHref="/activity?show=" />
    </div>
  );
}
