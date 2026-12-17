import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getMyExpenses } from "@/lib/data";
import { formatCompactAmount, formatMoney } from "@/lib/format";
import {
  categoryCoinParts,
  currentMonthKey,
  monthKeyLabel,
  myShareEntries,
  parseInsightsSelection,
  shiftMonthKey,
  summarizeInsightsRange,
  type InsightsSelection,
  type SpentWith,
} from "@/lib/insights";
import { SegmentedCoin, type SegmentedSlice } from "@/components/Coins";
import { SpentWithPicker, type SpentWithOption } from "@/components/SpentWithPicker";
import { Avatar } from "@/components/Avatar";
import { categoryColor, coinSlices, OTHER_CATEGORY_COLOR } from "@/lib/split-coin";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

// Insights redesign (#124): one lens (period + Spent with) in the URL,
// every figure from the same filtered entry set. Category color
// follows the category name; teal/orange keep their owed/owe meaning
// on balance surfaces and never label a category here.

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

const HEAT_SHADES = ["#EDE9FE", "#C4B5FD", "#8B5CF6", "#6D28D9", "#4C1D95"];

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; month?: string; with?: string; category?: string; day?: string }>;
}) {
  const me = await requireUser();
  const sp = await searchParams;
  const selection = parseInsightsSelection(sp.period, sp.month);
  const currency = me.defaultCurrency;
  const expenses = await getMyExpenses(me.id);
  const entries = myShareEntries(expenses, me.id, currency);

  // Spent-with options from all history, so an option never vanishes
  // just because the current period is empty. Unknown ids fall back
  // to Everyone (never an error, never a leak).
  const people = new Map<string, { name: string; count: number }>();
  const groups = new Map<string, { name: string; count: number }>();
  for (const entry of entries) {
    for (const person of entry.participants) {
      if (person.id === me.id) continue;
      const row = people.get(person.id) ?? { name: person.name, count: 0 };
      row.count += 1;
      people.set(person.id, row);
    }
    if (entry.groupId && entry.groupName) {
      const row = groups.get(entry.groupId) ?? { name: entry.groupName, count: 0 };
      row.count += 1;
      groups.set(entry.groupId, row);
    }
  }
  let spentWith: SpentWith = { type: "everyone" };
  let withParam: string | null = null;
  let withLabel = "Everyone";
  if (sp.with?.startsWith("person:") && people.has(sp.with.slice(7))) {
    const id = sp.with.slice(7);
    spentWith = { type: "person", id };
    withParam = sp.with;
    withLabel = people.get(id)!.name;
  } else if (sp.with?.startsWith("group:") && groups.has(sp.with.slice(6))) {
    const id = sp.with.slice(6);
    spentWith = { type: "group", id };
    withParam = sp.with;
    withLabel = groups.get(id)!.name;
  }

  const summary = summarizeInsightsRange(entries, selection, spentWith, me.id);
  const { range } = summary;
  const category = sp.category && summary.categories.some((row) => row.name === sp.category)
    ? sp.category
    : null;
  const day = sp.day && summary.heatmap.some((d) => d.key === sp.day) ? sp.day : null;
  const lens: Lens = { selection, withParam, category, day };

  const spentWithOptions: SpentWithOption[] = [
    {
      href: lensHref({ selection, withParam: null, category: null, day: null }),
      label: "Everyone",
      sublabel: "All shared expenses",
      selected: withParam === null,
    },
    ...[...groups.entries()]
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([id, group]) => ({
        href: lensHref({ selection, withParam: `group:${id}`, category: null, day: null }),
        label: group.name,
        sublabel: `Group · ${group.count} expense${group.count === 1 ? "" : "s"}`,
        selected: withParam === `group:${id}`,
      })),
    ...[...people.entries()]
      .sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([id, person]) => ({
        href: lensHref({ selection, withParam: `person:${id}`, category: null, day: null }),
        label: person.name,
        sublabel: `Person · ${person.count} expense${person.count === 1 ? "" : "s"}`,
        selected: withParam === `person:${id}`,
      })),
  ];

  const monthKey = selection.kind === "month" && selection.month ? selection.month : currentMonthKey();
  const periodPills: { label: string; href: string; active: boolean }[] = [
    { label: "7D", href: lensHref({ selection: { kind: "7d", month: null }, withParam, category: null, day: null }), active: selection.kind === "7d" },
    { label: "30D", href: lensHref({ selection: { kind: "30d", month: null }, withParam, category: null, day: null }), active: selection.kind === "30d" },
    { label: "6M", href: lensHref({ selection: { kind: "6m", month: null }, withParam, category: null, day: null }), active: selection.kind === "6m" },
    { label: "All", href: lensHref({ selection: { kind: "all", month: null }, withParam, category: null, day: null }), active: selection.kind === "all" },
  ];
  const pillClass = (active: boolean) =>
    `flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition ${
      active ? "bg-white text-ink shadow-sm" : "text-neutral-600 hover:text-ink"
    }`;

  // Category coin: top categories + Other in rank order, colored by
  // category identity (#124). Legend lists every category.
  const categoryParts = categoryCoinParts(
    summary.categories.map((row) => ({ name: row.name, cents: row.cents, percent: row.percent })),
    5,
  );
  const categorySlices: (SegmentedSlice & { label: string })[] = coinSlices(categoryParts).map((slice, i) => {
    const part = categoryParts[i];
    return {
      ...slice,
      label: part.label,
      fill: part.isOther ? OTHER_CATEGORY_COLOR : categoryColor(part.label),
      opacity: 1,
    };
  });

  const deltaText =
    summary.deltaCents === null || range.previousLabel === null
      ? null
      : summary.deltaCents === 0
        ? `Same as ${range.previousLabel}.`
        : `${formatMoney(Math.abs(summary.deltaCents), currency)} ${summary.deltaCents > 0 ? "more" : "less"} than ${range.previousLabel}.`;

  const maxBucket = Math.max(1, ...summary.buckets.map((b) => Math.max(b.cents, b.previousCents)));
  const maxHeat = Math.max(1, ...summary.heatmap.map((d) => d.cents));
  const maxCovered = Math.max(1, ...summary.whoCovered.map((row) => row.cents));

  const listEntries = category
    ? summary.entries.filter((entry) => entry.category === category)
    : day
      ? summary.entries.filter((entry) => entry.date.toISOString().slice(0, 10) === day)
      : summary.topExpenses;
  const listTotal = listEntries.reduce((sum, entry) => sum + entry.cents, 0);
  const dayLabel = day ? summary.heatmap.find((d) => d.key === day)?.label : null;

  const storyCards: { key: string; text: string; from: string; href?: string }[] = [];
  if (summary.topCategory) {
    storyCards.push({
      key: "top",
      text: `${summary.topCategory.name} took ${formatMoney(summary.topCategory.cents, currency)} — ${summary.topCategory.percent}% of your share in ${range.label.startsWith("Last") ? `the ${range.label.toLowerCase()}` : range.label}.`,
      from: categoryColor(summary.topCategory.name),
      href: lensHref({ ...lens, category: summary.topCategory.name, day: null }),
    });
  }
  if (summary.sharedMost) {
    storyCards.push({
      key: "shared",
      text: `You shared most with ${summary.sharedMost.name}: ${formatMoney(summary.sharedMost.cents, currency)} of your share across ${summary.sharedMost.count} expense${summary.sharedMost.count === 1 ? "" : "s"}.`,
      from: "#0369A1",
      href: lensHref({ selection, withParam: `person:${summary.sharedMost.id}`, category: null, day: null }),
    });
  }
  if (summary.biggestJump) {
    storyCards.push({
      key: "jump",
      text: summary.biggestJump.isNew
        ? `${summary.biggestJump.name} is new in ${range.label.startsWith("Last") ? `the ${range.label.toLowerCase()}` : range.label}: ${formatMoney(summary.biggestJump.cents, currency)} where there was none before.`
        : `${summary.biggestJump.name} jumped most: up ${formatMoney(summary.biggestJump.changeCents, currency)} vs ${range.previousLabel}.`,
      from: categoryColor(summary.biggestJump.name),
      href: lensHref({ ...lens, category: summary.biggestJump.name, day: null }),
    });
  }

  return (
    <div className="mx-auto max-w-[60rem] space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Insights</h1>
        <p className="mt-1 text-sm text-neutral-500">
          Your share of shared expenses, in {currency}. Settlements don&rsquo;t count as spending.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <nav aria-label="Insights period" className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] items-center gap-1 rounded-xl bg-neutral-200/70 p-1 sm:w-auto">
          {periodPills.slice(0, 2).map((pill) => (
            <Link key={pill.label} href={pill.href} aria-current={pill.active ? "page" : undefined} className={pillClass(pill.active)}>
              {pill.label}
            </Link>
          ))}
          <span className={selection.kind === "month" ? "flex items-center justify-between rounded-lg bg-white shadow-sm" : "flex items-center justify-between"}>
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
              className={`flex min-h-11 items-center justify-center px-1 text-sm font-semibold ${selection.kind === "month" ? "text-ink" : "text-neutral-600 hover:text-ink"}`}
            >
              {monthKeyLabel(monthKey)}
            </Link>
            {monthKey < currentMonthKey() ? (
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
          </span>
          {periodPills.slice(2).map((pill) => (
            <Link key={pill.label} href={pill.href} aria-current={pill.active ? "page" : undefined} className={pillClass(pill.active)}>
              {pill.label}
            </Link>
          ))}
        </nav>
        <SpentWithPicker currentLabel={withLabel} options={spentWithOptions} />
      </div>

      <section aria-label="Spending total">
        <Card className="overflow-hidden px-5 py-5">
          <div aria-hidden="true" className="mb-4 h-1.5 rounded-full" style={{ background: "linear-gradient(90deg,#7C3AED,#0369A1,#0F766E,#B45309,#BE185D)" }} />
          <div className="text-xs font-bold uppercase tracking-widest text-neutral-400">
            Your share · {range.label}{withParam ? ` · with ${withLabel}` : ""}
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
        <Card>
          <p className="text-sm text-neutral-500">
            No shared spending {selection.kind === "month" ? `in ${range.label}` : range.label.toLowerCase()}{withParam ? ` with ${withLabel}` : ""}.{" "}
            {withParam ? (
              <Link href={lensHref({ selection, withParam: null, category: null, day: null })} className="font-semibold text-brand hover:underline">
                Clear the Spent with filter
              </Link>
            ) : (
              <Link href="/expenses/new" className="font-semibold text-brand hover:underline">Add an expense</Link>
            )}
            {" "}or pick another period above — your other periods are still here.
          </p>
        </Card>
      ) : (
        <>
          <section aria-label="Where it went">
            <h2 className="mb-1 text-lg font-semibold">Where it went</h2>
            <p className="mb-3 text-sm text-neutral-500">Tap a category to filter the expense list below.</p>
            <Card className="px-5 py-5">
              <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-8">
                <SegmentedCoin
                  slices={categorySlices}
                  size={168}
                  ariaLabel={`Spending by category: ${categoryParts
                    .map((part) => `${part.label} ${formatMoney(part.cents, currency)}`)
                    .join(", ")}.`}
                >
                  <div className="rounded-full border border-neutral-200 bg-white px-4 py-1.5 text-center shadow-md">
                    <div className="text-lg font-bold leading-tight tabular-nums text-ink">
                      {formatMoney(summary.totalCents, currency)}
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Your share</div>
                  </div>
                </SegmentedCoin>
                <div className="w-full min-w-0 flex-1">
                  <div className="divide-y divide-neutral-100">
                    {summary.categories.map((row) => {
                      const active = category === row.name;
                      return (
                        <Link
                          key={row.name}
                          href={lensHref({ ...lens, category: active ? null : row.name, day: null })}
                          aria-pressed={active}
                          className={`flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5 transition hover:bg-neutral-50 ${active ? "bg-violet-50 ring-1 ring-violet-200" : ""}`}
                        >
                          <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: categoryColor(row.name) }} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-ink">{row.name}</span>
                            <span className="block text-xs tabular-nums text-neutral-500">
                              {row.count} expense{row.count === 1 ? "" : "s"}
                              {range.previousLabel
                                ? row.isNew
                                  ? " · New"
                                  : row.changeCents !== 0
                                    ? ` · ${row.changeCents > 0 ? "up" : "down"} ${formatMoney(Math.abs(row.changeCents), currency)} vs ${range.previousLabel}`
                                    : " · same as before"
                                : ""}
                            </span>
                          </span>
                          <span className="w-10 shrink-0 text-right text-[13px] tabular-nums text-neutral-400">{row.percent}%</span>
                          <span className="w-24 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink sm:w-28">
                            {formatMoney(row.cents, currency)}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            </Card>
          </section>

          {storyCards.length > 0 && (
            <section aria-label="Spending story">
              <div className="grid gap-3 sm:grid-cols-3">
                {storyCards.map((card) => {
                  const inner = (
                    <span className="block h-full rounded-2xl px-4 py-4 text-[15px] font-medium leading-6 text-white shadow-sm" style={{ background: `linear-gradient(135deg, ${card.from}, #1E1B4B)` }}>
                      {card.text}
                    </span>
                  );
                  return card.href ? (
                    <Link key={card.key} href={card.href} className="block min-h-11 rounded-2xl transition hover:opacity-95">
                      {inner}
                    </Link>
                  ) : (
                    <div key={card.key}>{inner}</div>
                  );
                })}
              </div>
            </section>
          )}

          <section aria-label="Over time">
            <h2 className="mb-1 text-lg font-semibold">Over time</h2>
            <p className="mb-3 text-sm text-neutral-500">
              Bars are your share per {selection.kind === "7d" ? "day" : selection.kind === "30d" || selection.kind === "month" ? "week" : "month"}.
              {range.previousLabel ? ` Dashed outlines are ${range.previousLabel}.` : ""}
              {" "}The ringed bar is the current {selection.kind === "6m" || selection.kind === "all" ? "month" : "period"}.
              Amounts in {currency}, rounded.
            </p>
            <Card className="px-5 py-5">
              <div
                className="flex items-end gap-1.5 sm:gap-3"
                role="img"
                aria-label={`Spending over time: ${summary.buckets.map((b) => `${b.label} ${formatMoney(b.cents, currency)}`).join(", ")}.`}
              >
                {summary.buckets.map((bucket) => (
                  <div key={bucket.key} data-selected={bucket.isViewed || undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1.5" title={`${bucket.label}: ${formatMoney(bucket.cents, currency)}${range.previousLabel ? ` (previous ${formatMoney(bucket.previousCents, currency)})` : ""}`}>
                    <div className="relative flex h-32 w-full max-w-14 items-end justify-center">
                      {range.previousLabel && bucket.previousCents > 0 && (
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
                      {formatCompactAmount(bucket.cents)}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </section>

          <div className="grid gap-8 lg:grid-cols-2">
            <section aria-label="Who covered it">
              <h2 className="mb-1 text-lg font-semibold">Who covered it</h2>
              <p className="mb-3 text-sm text-neutral-500">
                Who paid for your share at the till. This is coverage, not a balance — settling happens on the settle screen.
              </p>
              <Card className="px-5 py-4">
                <div className="divide-y divide-neutral-100">
                  {summary.whoCovered.map((row) => (
                    <div key={row.id} className="flex min-h-11 items-center gap-3 py-2">
                      <Avatar name={row.isMe ? me.name : row.name} seed={row.id} size="balance" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-ink">{row.name}</span>
                        <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-neutral-100">
                          <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (row.cents / maxCovered) * 100)}%`, background: "#7C3AED" }} />
                        </span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-neutral-400">{row.count}×</span>
                      <span className="w-24 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                        {formatMoney(row.cents, currency)}
                      </span>
                    </div>
                  ))}
                </div>
                {summary.frontedForOthersCents > 0 && (
                  <p className="mt-3 text-sm text-neutral-500">
                    You fronted{" "}
                    <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(summary.frontedForOthersCents, currency)}</span>
                    {" "}for other people&rsquo;s shares in this period.
                  </p>
                )}
              </Card>
            </section>

            <section aria-label="Spending rhythm">
              <h2 className="mb-1 text-lg font-semibold">Spending rhythm</h2>
              <p className="mb-3 text-sm text-neutral-500">
                Your share each day in {summary.heatmapLabel}. Tap a day to see its expenses.
                {summary.biggestDay && (
                  <>
                    {" "}Biggest day: <span className="font-semibold text-ink">{summary.biggestDay.label}</span>,{" "}
                    <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatMoney(summary.biggestDay.cents, currency)}</span>.
                  </>
                )}
              </p>
              <Card className="px-5 py-4">
                <div className="grid max-w-md grid-cols-7 gap-1.5" role="group" aria-label={`Daily spending in ${summary.heatmapLabel}`}>
                  {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
                    <div key={d} aria-hidden="true" className="pb-0.5 text-center text-[11px] font-semibold text-neutral-400">{d}</div>
                  ))}
                  {summary.heatmap.length > 0 &&
                    Array.from({ length: new Date(summary.heatmap[0].key + "T12:00:00Z").getUTCDay() }).map((_, i) => (
                      <span key={`pad-${i}`} aria-hidden="true" />
                    ))}
                  {summary.heatmap.map((d) => {
                    const shade = d.cents === 0 ? "#F5F5F4" : HEAT_SHADES[Math.min(HEAT_SHADES.length - 1, Math.floor((d.cents / maxHeat) * HEAT_SHADES.length))];
                    const isBiggest = summary.biggestDay?.key === d.key;
                    return (
                      <Link
                        key={d.key}
                        href={lensHref({ ...lens, category: null, day: day === d.key ? null : d.key })}
                        aria-label={`${d.label}: ${formatMoney(d.cents, currency)}${isBiggest ? " (biggest day)" : ""}`}
                        aria-pressed={day === d.key}
                        title={`${d.label}: ${formatMoney(d.cents, currency)}`}
                        className={`flex aspect-square min-h-11 items-center justify-center rounded-lg text-[11px] font-semibold tabular-nums transition hover:ring-2 hover:ring-violet-300 ${
                          isBiggest ? "ring-2 ring-ink" : ""
                        } ${day === d.key ? "ring-2 ring-violet-600" : ""} ${!d.inRange ? "opacity-40" : ""}`}
                        style={{ backgroundColor: shade, color: d.cents / maxHeat > 0.45 ? "#FFFFFF" : "#44403C" }}
                      >
                        {Number(d.key.slice(8, 10))}
                      </Link>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-1.5 text-xs text-neutral-500">
                  <span>Less</span>
                  {["#F5F5F4", ...HEAT_SHADES].map((shade) => (
                    <span key={shade} aria-hidden="true" className="h-3 w-3 rounded" style={{ backgroundColor: shade }} />
                  ))}
                  <span>More</span>
                </div>
              </Card>
            </section>
          </div>

          <section aria-label={category || day ? "Filtered expenses" : "Top expenses"}>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">
                {category ? `${category} expenses` : day ? `Expenses on ${dayLabel}` : "Top expenses"}
              </h2>
              {(category || day) && (
                <>
                  <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold text-violet-900">
                    {listEntries.length} expense{listEntries.length === 1 ? "" : "s"} · {formatMoney(listTotal, currency)} your share
                  </span>
                  <Link href={lensHref({ ...lens, category: null, day: null })} className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline">
                    Clear filter
                  </Link>
                </>
              )}
            </div>
            {listEntries.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">No expenses match this filter in {range.label.toLowerCase()}.</p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {listEntries.slice(0, 20).map((expense) => (
                  <div key={expense.id} className="flex min-h-[52px] items-center gap-1 py-2 md:min-h-12">
                    <Link href={expense.href} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 transition hover:bg-neutral-50">
                      <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: categoryColor(expense.category) }} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-base font-medium sm:truncate">{expense.description}</span>
                        <span className="flex min-w-0 text-[13px] text-neutral-500">
                          <span className="min-w-0 truncate">
                            {expense.category} · {expense.where}
                          </span>
                          <span data-top-expense-date className="shrink-0 whitespace-nowrap">
                            {" "}· {expense.date.toISOString().slice(0, 10)}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block whitespace-nowrap text-base font-semibold tabular-nums">{formatMoney(expense.cents, currency)}</span>
                        <span className="block text-[13px] text-neutral-400">your share</span>
                      </span>
                    </Link>
                    <EditExpenseLink expenseId={expense.id} />
                  </div>
                ))}
              </div>
            )}
            {listEntries.length > 20 && (
              <p className="mt-2 text-[13px] text-neutral-500">Showing the latest 20 of {listEntries.length}.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
