import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getMyExpenses } from "@/lib/data";
import { formatCompactAmount, formatMoney } from "@/lib/format";
import {
  categoryCoinParts,
  currentMonthKey,
  hasSpendingStory,
  monthKeyLabel,
  myShareEntries,
  parseInsightsSelection,
  shiftMonthKey,
  spentWithChoices,
  summarizeInsightsRange,
  type InsightsSelection,
  type SpentWith,
} from "@/lib/insights";
import { SpentWithPicker, type SpentWithOption } from "@/components/SpentWithPicker";
import { Avatar } from "@/components/Avatar";
import { categoryColor } from "@/lib/split-coin";
import { InsightsExplorer } from "@/components/InsightsExplorer";
import { Card } from "@/components/ui/ui";
import { getViewerCalendarNow } from "@/lib/viewer-time-server";

export const dynamic = "force-dynamic";

// Insights (#124, interactive explorer #146): one lens (period +
// Spent with) in the URL, every figure from the same filtered entry
// set. Category/day taps filter in place inside InsightsExplorer;
// the URL still seeds the initial category/day so links stay
// shareable. Category color follows the category name; teal/orange
// keep their owed/owe meaning and never label a category here.

interface Lens {
  selection: InsightsSelection;
  withParam: string | null;
  category: string | null;
  day: string | null;
}

function lensHref(lens: Lens): string {
  const params = new URLSearchParams();
  const { selection } = lens;
  if (selection.kind === "month") {
    params.set("period", "month");
    if (selection.month) params.set("month", selection.month);
  } else {
    params.set("period", selection.kind);
  }
  if (lens.withParam) params.set("with", lens.withParam);
  if (lens.category) params.set("category", lens.category);
  if (lens.day) params.set("day", lens.day);
  return `/insights?${params.toString()}`;
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; month?: string; with?: string; category?: string; day?: string }>;
}) {
  const me = await requireUser();
  const sp = await searchParams;
  // #146: "today / this month" follow the viewer's local calendar
  // (browser IANA zone cookie), not UTC.
  const calendarNow = await getViewerCalendarNow();
  const selection = parseInsightsSelection(sp.period, sp.month, calendarNow);
  const currency = me.defaultCurrency;
  const expenses = await getMyExpenses(me.id);
  const entries = myShareEntries(expenses, me.id, currency);

  // Unknown ids fall back to Everyone (never an error, never a leak).
  // Counts are all-time and say so (#146) — they are not period counts.
  const choices = spentWithChoices(entries, me.id);
  const chosen = choices.find((choice) => choice.value === sp.with) ?? null;
  const spentWith: SpentWith = chosen ? { type: chosen.kind, id: chosen.id } : { type: "everyone" };
  const withParam = chosen?.value ?? null;
  const withLabel = chosen?.name ?? "Everyone";
  const withKind = spentWith.type;

  const summary = summarizeInsightsRange(entries, selection, spentWith, me.id, calendarNow);
  const { range } = summary;
  const category = sp.category && summary.categories.some((row) => row.name === sp.category)
    ? sp.category
    : null;
  const day = sp.day && summary.heatmap.some((d) => d.key === sp.day && !d.isFuture) ? sp.day : null;

  const spentWithOptions: SpentWithOption[] = [
    {
      href: lensHref({ selection, withParam: null, category: null, day: null }),
      label: "Everyone",
      sublabel: "All shared expenses",
      selected: withParam === null,
    },
    ...choices.map((choice) => ({
      href: lensHref({ selection, withParam: choice.value, category: null, day: null }),
      label: choice.name,
      sublabel: `${choice.kind === "group" ? "Group" : "Person"} · ${choice.count} expense${choice.count === 1 ? "" : "s"} all time`,
      selected: choice.value === withParam,
    })),
  ];

  const monthKey = selection.kind === "month" && selection.month ? selection.month : currentMonthKey(calendarNow);
  const periodPills: { label: string; href: string; active: boolean }[] = [
    { label: "7D", href: lensHref({ selection: { kind: "7d", month: null }, withParam, category: null, day: null }), active: selection.kind === "7d" },
    { label: "30D", href: lensHref({ selection: { kind: "30d", month: null }, withParam, category: null, day: null }), active: selection.kind === "30d" },
    { label: "6M", href: lensHref({ selection: { kind: "6m", month: null }, withParam, category: null, day: null }), active: selection.kind === "6m" },
    { label: "All", href: lensHref({ selection: { kind: "all", month: null }, withParam, category: null, day: null }), active: selection.kind === "all" },
  ];
  const pillClass = (active: boolean) =>
    `flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition ${
      active ? "bg-raised text-ink shadow-sm" : "text-neutral-600 hover:text-ink"
    }`;

  // Category coin parts: top categories + Other in rank order (#146).
  const categoryParts = categoryCoinParts(
    summary.categories.map((row) => ({ name: row.name, cents: row.cents, percent: row.percent })),
    5,
  );

  const deltaText =
    summary.deltaCents === null || range.previousLabel === null
      ? null
      : summary.previousTotalCents === 0
        ? // #243/#357: an empty comparison window makes the delta
          // the whole total dressed as growth, whether or not older
          // history exists outside that window. Say so plainly;
          // zero against zero needs no comparison line at all.
          summary.totalCents === 0
          ? null
          : `No spending in ${range.previousLabel} to compare with.`
        : summary.deltaCents === 0
        ? `Same as ${range.previousLabel}.`
        : `${formatMoney(Math.abs(summary.deltaCents), currency)} ${summary.deltaCents > 0 ? "more" : "less"} than ${range.previousLabel}.`;

  const maxBucket = Math.max(1, ...summary.buckets.map((b) => Math.max(b.cents, b.isFuture ? 0 : b.previousCents)));
  const othersCovered = summary.whoCovered.filter((row) => !row.isMe);
  const myCoverage = summary.whoCovered.find((row) => row.isMe) ?? null;
  const maxCovered = Math.max(1, ...othersCovered.map((row) => row.cents));

  // Story cards (#146): capped, suppressed when the period is too
  // sparse to tell a story, biggest-jump already deduped against the
  // top category in lib, and the shared-most card never silently
  // re-lenses the page — it is a plain card, not a filter link.
  const storyCards: { key: string; text: string; from: string }[] = [];
  if (hasSpendingStory(summary)) {
    if (summary.topCategory) {
      storyCards.push({
        key: "top",
        text: `${summary.topCategory.name} took ${formatMoney(summary.topCategory.cents, currency)} — ${summary.topCategory.percent}% of your share in ${range.label.startsWith("Last") ? `the ${range.label.toLowerCase()}` : range.label}.`,
        from: categoryColor(summary.topCategory.name),
      });
    }
    if (summary.sharedMost) {
      storyCards.push({
        key: "shared",
        text: `You shared most with ${summary.sharedMost.name}: ${formatMoney(summary.sharedMost.cents, currency)} of your share across ${summary.sharedMost.count} expense${summary.sharedMost.count === 1 ? "" : "s"}.`,
        from: "#0369A1",
      });
    }
    if (summary.biggestJump) {
      storyCards.push({
        key: "jump",
        text: summary.biggestJump.isNew
          ? `${summary.biggestJump.name} is new in ${range.label.startsWith("Last") ? `the ${range.label.toLowerCase()}` : range.label}: ${formatMoney(summary.biggestJump.cents, currency)} where there was none before.`
          : `${summary.biggestJump.name} jumped most: up ${formatMoney(summary.biggestJump.changeCents, currency)} vs ${range.previousLabel}.`,
        from: categoryColor(summary.biggestJump.name),
      });
    }
  }

  const bucketUnit =
    selection.kind === "7d" ? "day" : selection.kind === "30d" || selection.kind === "month" ? "week" : "month";
  const overTime = (
    <section aria-label="Over time" className="min-w-0">
      <h2 className="mb-1 text-lg font-semibold">Over time</h2>
      <p className="mb-3 text-sm text-neutral-500">
        Bars are your share per {bucketUnit}.
        {range.previousLabel ? ` Dashed outlines are ${range.previousLabel}.` : ""}
        {summary.buckets.some((b) => b.isViewed) ? ` The ringed bar is the current ${bucketUnit}.` : ""}
        {summary.buckets.some((b) => b.isFuture) ? " Faded bars are still ahead." : ""}
        {" "}Amounts in {currency}, rounded.
      </p>
      <Card className="px-5 py-5">
        <div
          className="flex min-w-0 items-end gap-1.5 sm:gap-3"
          role="img"
          aria-label={`Spending over time: ${summary.buckets.map((b) => (b.isFuture ? `${b.label} future` : `${b.label} ${formatMoney(b.cents, currency)}`)).join(", ")}.`}
        >
          {summary.buckets.map((bucket) => (
            <div
              key={bucket.key}
              data-selected={bucket.isViewed || undefined}
              data-future={bucket.isFuture || undefined}
              className={`flex min-w-0 flex-1 flex-col items-center gap-1.5 ${bucket.isFuture ? "opacity-40" : ""}`}
              title={
                bucket.isFuture
                  ? `${bucket.label}: future`
                  : `${bucket.label}: ${formatMoney(bucket.cents, currency)}${range.previousLabel ? ` (previous ${formatMoney(bucket.previousCents, currency)})` : ""}`
              }
            >
              <div className="relative flex h-32 w-full max-w-14 items-end justify-center">
                {!bucket.isFuture && range.previousLabel && bucket.previousCents > 0 && (
                  <div
                    aria-hidden="true"
                    className="absolute bottom-0 w-full rounded-t-md border-2 border-dashed border-neutral-400"
                    style={{ height: `${Math.max(3, (bucket.previousCents / maxBucket) * 100)}%` }}
                  />
                )}
                <div
                  aria-hidden="true"
                  className={`relative w-3/5 rounded-t-md ${bucket.isViewed ? "ring-2 ring-ink ring-offset-1" : ""}`}
                  style={{
                    height: `${bucket.cents > 0 ? Math.max(3, (bucket.cents / maxBucket) * 100) : 1.5}%`,
                    background: bucket.cents > 0 ? "linear-gradient(180deg,#8B5CF6,#6D28D9)" : "#E5E5E5",
                  }}
                />
              </div>
              <div className={`max-w-full truncate text-[11px] sm:text-xs ${bucket.isViewed ? "font-bold text-ink" : "font-medium text-neutral-500"}`}>
                {bucket.shortLabel}
              </div>
              <div data-bucket-amount className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-neutral-600 sm:text-xs">
                {bucket.isFuture ? "future" : formatCompactAmount(bucket.cents, currency)}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </section>
  );

  const whoCovered = (
    <section aria-label="Who covered it" className="min-w-0">
      <h2 className="mb-1 text-lg font-semibold">Who covered it</h2>
      <p className="mb-3 text-sm text-neutral-500">
        Who paid for your share at the till. This is coverage, not a balance — tap a person to
        settle up with them.
      </p>
      <Card className="px-5 py-4">
        {othersCovered.length > 0 ? (
          <div className="divide-y divide-neutral-100">
            {othersCovered.map((row) => (
              <Link
                key={row.id}
                href={`/settle?person=${row.id}&back=/insights`}
                aria-label={`Settle up with ${row.name}`}
                className="flex min-h-11 items-center gap-3 rounded-lg py-2 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
              >
                <Avatar name={row.name} seed={row.id} size="balance" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{row.name}</span>
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-neutral-100">
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (row.cents / maxCovered) * 100)}%`, background: "#7C3AED" }} />
                  </span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-neutral-400">{row.count}×</span>
                <span className="shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                  {formatMoney(row.cents, currency)}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-neutral-500">Nobody else covered your share in this period.</p>
        )}
        {myCoverage && (
          <p className="mt-3 text-sm text-neutral-500">
            You covered{" "}
            <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(myCoverage.cents, currency)}</span>
            {" "}of your own share ({myCoverage.count} expense{myCoverage.count === 1 ? "" : "s"}).
          </p>
        )}
        {summary.frontedForOthersCents > 0 && (
          <p className="mt-1 text-sm text-neutral-500">
            Separately, you fronted{" "}
            <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(summary.frontedForOthersCents, currency)}</span>
            {" "}for other people&rsquo;s shares in this period.
          </p>
        )}
      </Card>
    </section>
  );

  const story = storyCards.length > 0 ? (
    <section aria-label="Spending story" className="min-w-0">
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        {storyCards.slice(0, 3).map((card) => (
          <div
            key={card.key}
            className="min-w-0 rounded-2xl px-4 py-4 text-[15px] font-medium leading-6 text-onbrand shadow-sm"
            style={{ background: `linear-gradient(135deg, ${card.from}, #1E1B4B)` }}
          >
            {card.text}
          </div>
        ))}
      </div>
    </section>
  ) : null;

  return (
    <div className="mx-auto min-w-0 max-w-[60rem] space-y-8">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold">Insights</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Your share of shared expenses, in {currency}.{" "}
          {summary.convertedFromCurrencies.length > 0 && (
            <>
              Includes {summary.convertedFromCurrencies.join(" and ")} expenses converted at
              approximate built-in rates, so totals may differ from settle-up amounts.{" "}
            </>
          )}
          Settlements don&rsquo;t count as spending.
        </p>
      </div>

      {/* #148: the month stepper is its own control, separate from the
          rolling-range pills; both keep equal 44px heights and the
          month label never wraps at phone width. */}
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <nav
            aria-label="Insights month"
            className="flex items-center gap-1 rounded-xl bg-neutral-200/70 p-1"
          >
            <Link
              href={lensHref({ selection: { kind: "month", month: shiftMonthKey(monthKey, -1) }, withParam, category: null, day: null })}
              aria-label="Previous month"
              className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-base font-bold text-neutral-600 transition hover:text-ink"
            >
              ‹
            </Link>
            <Link
              href={lensHref({ selection: { kind: "month", month: monthKey }, withParam, category: null, day: null })}
              aria-current={selection.kind === "month" ? "page" : undefined}
              className={`flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg px-2 text-sm font-semibold ${
                selection.kind === "month" ? "bg-raised text-ink shadow-sm" : "text-neutral-600 hover:text-ink"
              }`}
            >
              {monthKeyLabel(monthKey)}
            </Link>
            {monthKey < currentMonthKey(calendarNow) ? (
              <Link
                href={lensHref({ selection: { kind: "month", month: shiftMonthKey(monthKey, 1) }, withParam, category: null, day: null })}
                aria-label="Next month"
                className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-base font-bold text-neutral-600 transition hover:text-ink"
              >
                ›
              </Link>
            ) : (
              <span aria-hidden="true" className="flex min-h-11 min-w-11 items-center justify-center text-base font-bold text-neutral-300">›</span>
            )}
          </nav>
          <nav aria-label="Insights period" className="flex items-center gap-1 rounded-xl bg-neutral-200/70 p-1">
            {periodPills.map((pill) => (
              <Link key={pill.label} href={pill.href} aria-current={pill.active ? "page" : undefined} className={pillClass(pill.active)}>
                {pill.label}
              </Link>
            ))}
          </nav>
        </div>
        <SpentWithPicker currentLabel={withLabel} options={spentWithOptions} />
      </div>

      <section aria-label="Spending total" className="min-w-0">
        <Card className="overflow-hidden px-5 py-5">
          <div aria-hidden="true" className="mb-4 h-1.5 rounded-full" style={{ background: "linear-gradient(90deg,#7C3AED,#0369A1,#0F766E,#B45309,#BE185D)" }} />
          <div className="text-xs font-bold uppercase tracking-widest text-neutral-400">
            Your share · {range.label}
            {withKind === "person" ? ` · expenses involving ${withLabel}` : withKind === "group" ? ` · in ${withLabel}` : ""}
          </div>
          <div className="mt-1 text-[40px] font-semibold leading-tight tracking-tight tabular-nums">
            {formatMoney(summary.totalCents, currency)}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-neutral-600">
            {deltaText && <span className="font-medium text-ink">{deltaText}</span>}
            <span>
              <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(summary.dailyAverageCents, currency)}</span>
              {" "}a day{range.isPartial ? " so far" : ""}
            </span>
            <span>{summary.expenseCount} expense{summary.expenseCount === 1 ? "" : "s"}</span>
          </div>
        </Card>
      </section>

      {summary.totalCents === 0 ? (
        <>
          <Card>
            <p className="text-sm text-neutral-500">
              No shared spending {selection.kind === "month" ? `in ${range.label}` : `in ${range.label.toLowerCase()}`}
              {withKind === "person" ? ` involving ${withLabel}` : withKind === "group" ? ` in ${withLabel}` : ""}.
              {summary.lastActiveMonth && (
                <>
                  {" "}Last shared spending was {summary.lastActiveMonth.label}:{" "}
                  <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                    {formatMoney(summary.lastActiveMonth.cents, currency)}
                  </span>{" "}
                  across {summary.lastActiveMonth.count} expense{summary.lastActiveMonth.count === 1 ? "" : "s"}.
                </>
              )}
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4">
              <Link
                href="/expenses/new"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
              >
                Add an expense
              </Link>
              {summary.lastActiveMonth && (
                <Link
                  href={lensHref({
                    selection: { kind: "month", month: summary.lastActiveMonth.key },
                    withParam,
                    category: null,
                    day: null,
                  })}
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                >
                  View {summary.lastActiveMonth.label}
                </Link>
              )}
              {withParam && (
                <Link
                  href={lensHref({ selection, withParam: null, category: null, day: null })}
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                >
                  Clear the Spent with filter
                </Link>
              )}
            </div>
          </Card>
          {/* #146: an empty period keeps its trend context, not only an apology. */}
          {overTime}
        </>
      ) : (
        <InsightsExplorer
          currency={currency}
          periodLabel={range.label}
          previousLabel={
            summary.hasEarlierHistory && summary.previousTotalCents !== null && summary.previousTotalCents > 0
              ? range.previousLabel
              : null
          }
          totalCents={summary.totalCents}
          categories={summary.categories}
          parts={categoryParts}
          entries={summary.entries.map((entry) => ({
            id: entry.id,
            description: entry.description,
            category: entry.category,
            date: entry.date.toISOString().slice(0, 10),
            cents: entry.cents,
            where: entry.where,
            href: entry.href,
          }))}
          topEntryIds={summary.topExpenses.map((entry) => entry.id)}
          heatmap={summary.heatmap}
          heatmapLabel={summary.heatmapLabel}
          biggestDayKey={summary.biggestDay?.key ?? null}
          initialCategory={category}
          initialDay={day}
          story={story}
          overTime={overTime}
          whoCovered={whoCovered}
        />
      )}
    </div>
  );
}
