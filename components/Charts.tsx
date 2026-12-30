"use client";

import { useState } from "react";
import { formatCompactAmount, formatMoney } from "@/lib/format";
import type { MonthAmount, RankedAmount } from "@/lib/insights";

// Calm analysis primitives: one hue, direct labels, no legends, no
// gridlines. Categories are ranked lists with a thin proportion track;
// the monthly trend is the only chart and it is plain CSS columns.

function RankedRow({ item, currency, topCents }: { item: RankedAmount; currency: string; topCents: number }) {
  const width = topCents > 0 ? Math.max(2, Math.round((item.cents / topCents) * 100)) : 0;
  return (
    <div className="py-2.5">
      <div className="flex min-w-0 items-baseline gap-3">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 translate-y-[-1px] rounded-full bg-brand" />
        <span className="min-w-0 flex-1 break-words text-[15px] font-medium text-ink">{item.name}</span>
        <span className="shrink-0 text-[13px] tabular-nums text-neutral-400">{item.percent}%</span>
        <span className="w-28 shrink-0 whitespace-nowrap text-right text-[15px] font-semibold tabular-nums text-ink">
          {formatMoney(item.cents, currency)}
        </span>
      </div>
      <div aria-hidden="true" className="ml-5 mt-1.5 h-1 overflow-hidden rounded-full bg-neutral-100">
        <div className="h-full rounded-full bg-brand" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

export function RankedAmountList({
  items,
  currency,
  emptyText,
  collapseAfter,
}: {
  items: RankedAmount[];
  currency: string;
  emptyText: string;
  collapseAfter?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return <p className="py-2 text-sm text-neutral-500">{emptyText}</p>;
  const topCents = items[0]?.cents ?? 0;
  const shouldCollapse = collapseAfter !== undefined && items.length > collapseAfter + 1;
  const visible = shouldCollapse && !expanded ? items.slice(0, collapseAfter) : items;
  const hidden = shouldCollapse ? items.slice(collapseAfter) : [];
  const other: RankedAmount | null = hidden.length
    ? {
        name: "Other",
        cents: hidden.reduce((sum, item) => sum + item.cents, 0),
        percent: hidden.reduce((sum, item) => sum + item.percent, 0),
      }
    : null;

  return (
    <div className="divide-y divide-neutral-100">
      {visible.map((item) => (
        <RankedRow key={item.id ?? item.name} item={item} currency={currency} topCents={topCents} />
      ))}
      {other && !expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={expanded}
          className="block w-full rounded-lg text-left transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
        >
          <RankedRow item={other} currency={currency} topCents={topCents} />
          <span className="sr-only">Show the remaining categories</span>
        </button>
      )}
      {shouldCollapse && expanded && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          aria-expanded={expanded}
          className="flex min-h-11 items-center text-sm font-semibold text-brand hover:underline md:min-h-0 md:py-2"
        >
          Show less
        </button>
      )}
    </div>
  );
}

export function MonthlyTrend({ data, currency }: { data: MonthAmount[]; currency: string }) {
  const max = Math.max(0, ...data.map((month) => month.cents));
  if (data.length === 0) return null;
  return (
    <div className="flex h-48 items-end gap-2 sm:gap-4" role="img" aria-label="Monthly spending trend">
      {data.map((month) => {
        const height = max > 0 ? Math.max(month.cents > 0 ? 4 : 1, Math.round((month.cents / max) * 100)) : 1;
        const showMobileLabel = month.isCurrent || month.cents === max;
        return (
          <div key={month.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
            <div
              className={`h-5 whitespace-nowrap text-[11px] font-semibold tabular-nums text-neutral-600 sm:text-xs ${showMobileLabel ? "block" : "hidden md:block"}`}
              aria-hidden="true"
            >
              <span className="md:hidden">{formatCompactAmount(month.cents, currency)}</span>
              <span className="hidden md:inline">{formatMoney(month.cents, currency)}</span>
            </div>
            <div
              title={`${month.label}: ${formatMoney(month.cents, currency)}`}
              className={`w-full max-w-12 rounded-t-md bg-brand ${month.isCurrent ? "opacity-100" : "opacity-35"}`}
              style={{ height: `${height}%` }}
            />
            <div className="text-xs font-medium text-neutral-500">
              <span className="sm:hidden">{month.shortLabel.slice(0, 1)}</span>
              <span className="hidden sm:inline">{month.shortLabel}</span>
            </div>
            <span className="sr-only">
              {month.label}: {formatMoney(month.cents, currency)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Group spending analysis, shown below the expense list: category and
 *  payer ranked lists plus the single monthly column chart. */
export function GroupSpending({
  byMonth,
  byCategory,
  byPayer,
  currency,
}: {
  byMonth: MonthAmount[];
  byCategory: RankedAmount[];
  byPayer: RankedAmount[];
  currency: string;
}) {
  if (byCategory.length === 0) return <p className="text-sm text-neutral-500">No group spending yet.</p>;
  return (
    <div className="space-y-8">
      <section aria-label="Group spending by category">
        <h3 className="mb-1 font-semibold">By category</h3>
        <RankedAmountList items={byCategory} currency={currency} emptyText="No group spending yet." collapseAfter={5} />
      </section>
      <section aria-label="Group spending by month">
        <h3 className="mb-3 font-semibold">By month</h3>
        <p className="mb-2 text-sm text-neutral-500 md:hidden">Amounts in {currency}, rounded.</p>
        <MonthlyTrend data={byMonth} currency={currency} />
      </section>
      {byPayer.length > 0 && (
        <section aria-label="Who fronted the money">
          <h3 className="mb-1 font-semibold">Who fronted the money</h3>
          <RankedAmountList items={byPayer} currency={currency} emptyText="No payments yet." />
        </section>
      )}
    </div>
  );
}
