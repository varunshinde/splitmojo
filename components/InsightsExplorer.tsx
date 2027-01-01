"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { formatMoney, formatMoneySymbol } from "@/lib/format";
import { minorPerMajor } from "@/lib/currency";
import { coinPillFontSize } from "@/lib/coin-pill"; // donut center: 109px budget = 96px hole at the helper's 88% share (#181)
import type { CategoryCoinPart, HeatmapDay, InsightsCategoryRow } from "@/lib/insights";
import { categoryColor, coinSlices, donutSlicePath, OTHER_CATEGORY_COLOR } from "@/lib/split-coin";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { Card } from "@/components/ui/ui";

// Interactive Insights explorer (#146, #153): the category coin and
// its legend filter the expense list directly beneath them; the
// spending-rhythm heatmap shows a tapped day's expenses in a panel
// beside it on desktop and directly beneath it on mobile. The two
// selections are decoupled and nothing ever scrolls the page, so a
// tap's result always appears next to the control that was tapped.
// All money figures
// arrive precomputed from the server summary; this component only
// filters already-computed entries for list display, it never
// re-aggregates spending. Category colors are identity only; the
// owed/owe direction colors never label a category here.

export interface ExplorerEntry {
  id: string;
  description: string;
  category: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  cents: number;
  where: string;
  href: string;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso: string): string {
  return `${MONTH_SHORT[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
}

const HEAT_SHADES = ["#EDE9FE", "#C4B5FD", "#8B5CF6", "#6D28D9", "#4C1D95"];

const ROW_PAGE = 20;

function ExpenseRows({
  entries,
  currency,
  markDates = false,
}: {
  entries: ExplorerEntry[];
  currency: string;
  markDates?: boolean;
}) {
  // Expand in place 20 at a time (#146 item 13): every entry is
  // already on the client, but one-tap show-all would bury the rest
  // of the page under hundreds of rows/tab stops. Callers key this
  // component by selection/day so expansion never carries across
  // filters. Append-only, no scroll movement.
  const [visible, setVisible] = useState(ROW_PAGE);
  const shown = Math.min(visible, entries.length);
  return (
    <>
      <div className="divide-y divide-neutral-100">
        {entries.slice(0, shown).map((expense) => (
          <div key={expense.id} className="flex min-h-[52px] items-center gap-1 py-2 md:min-h-12">
            <Link
              href={expense.href}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 transition hover:bg-neutral-50"
            >
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 rounded"
                style={{ backgroundColor: categoryColor(expense.category) }}
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-medium sm:truncate">{expense.description}</span>
                <span
                  className="flex min-w-0 text-[13px] text-neutral-500"
                  title={`${expense.category} · ${expense.where}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="hidden sm:inline">{expense.category} · </span>
                    {expense.where}
                  </span>
                  <span {...(markDates ? { "data-top-expense-date": true } : {})} className="shrink-0 whitespace-nowrap">
                    {" "}· {shortDate(expense.date)}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block whitespace-nowrap text-base font-semibold tabular-nums">
                  {formatMoney(expense.cents, currency)}
                </span>
                <span className="block text-[13px] text-neutral-400">your share</span>
              </span>
            </Link>
            <EditExpenseLink expenseId={expense.id} label={`${expense.description}, ${formatMoney(expense.cents, currency)} your share`} />
          </div>
        ))}
      </div>
      {entries.length > ROW_PAGE && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          {shown < entries.length && (
            <button
              type="button"
              onClick={() => setVisible((count) => count + ROW_PAGE)}
              aria-label={`Show ${Math.min(ROW_PAGE, entries.length - shown)} more expenses, showing ${shown} of ${entries.length}`}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
            >
              Show {Math.min(ROW_PAGE, entries.length - shown)} more
            </button>
          )}
          <p aria-live="polite" className="text-[13px] text-neutral-500">
            {shown < entries.length ? `Showing ${shown} of ${entries.length}.` : `Showing all ${entries.length}.`}
          </p>
        </div>
      )}
    </>
  );
}

export function InsightsExplorer({
  currency,
  periodLabel,
  previousLabel,
  totalCents,
  categories,
  parts,
  entries,
  topEntryIds,
  heatmap,
  heatmapLabel,
  biggestDayKey,
  initialCategory,
  initialDay,
  story,
  overTime,
  whoCovered,
}: {
  currency: string;
  periodLabel: string;
  previousLabel: string | null;
  totalCents: number;
  categories: InsightsCategoryRow[];
  parts: CategoryCoinPart[];
  entries: ExplorerEntry[];
  topEntryIds: string[];
  heatmap: HeatmapDay[];
  heatmapLabel: string;
  biggestDayKey: string | null;
  initialCategory: string | null;
  initialDay: string | null;
  story: ReactNode;
  overTime: ReactNode;
  whoCovered: ReactNode;
}) {
  // Selection is a coin-part id, a constituent category name (when
  // Other is expanded), or null. A day selection is independent: its
  // panel lives beside the heatmap, so neither selection clears or
  // moves the other (#153).
  const [selected, setSelected] = useState<string | null>(initialCategory);
  const [day, setDay] = useState<string | null>(initialDay);
  // Unfiltered list starts as Top expenses; one tap swaps it to the
  // full period list, newest first (#146 item 13). Selecting a
  // category always returns to the filtered list.
  const [showAllPeriod, setShowAllPeriod] = useState(false);

  // #245: part percents come from the one per-category allocation in
  // lib; re-allocating across grouped parts made legend and story
  // card disagree for the same category.
  // Fixed amount column sized to the widest amount on show, so the
  // percent column's right edge aligns across legend rows instead of
  // jogging left on the widest-amount row (#150 verifier note).
  const legendGrid = useMemo(() => {
    const widest = Math.max(
      0,
      ...parts.map((part) => formatMoney(part.cents, currency).length),
      ...categories.map((row) => formatMoney(row.cents, currency).length),
    );
    return { gridTemplateColumns: `auto minmax(0,1fr) 2.25rem ${(widest * 0.56 + 0.3).toFixed(2)}rem` };
  }, [parts, categories, currency]);
  const slices = useMemo(() => coinSlices(parts), [parts]);
  const categoryByName = useMemo(() => new Map(categories.map((row) => [row.name, row])), [categories]);
  const otherPart = parts.find((part) => part.isOther) ?? null;
  const selectedPart = parts.find((part) => part.id === selected) ?? null;
  const selectedConstituent =
    selected && !selectedPart && otherPart?.constituents.includes(selected) ? selected : null;
  const otherExpanded = selected === "__other__" || selectedConstituent !== null;

  const togglePart = (partId: string) => {
    setShowAllPeriod(false);
    setSelected((current) => (current === partId ? null : partId));
  };
  const toggleConstituent = (name: string) => {
    setShowAllPeriod(false);
    setSelected((current) => (current === name ? "__other__" : name));
  };
  const clearCategory = () => {
    setShowAllPeriod(false);
    setSelected(null);
  };
  const toggleDay = (key: string) => {
    setDay((current) => (current === key ? null : key));
  };
  const closeDay = () => {
    const key = day;
    setDay(null);
    // The close button unmounts with the panel; return focus to the
    // day cell without scrolling (#153).
    if (key) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[data-rhythm-day="${key}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  };

  const partStats = (part: CategoryCoinPart) => {
    const rows = part.constituents
      .map((name) => categoryByName.get(name))
      .filter((row): row is InsightsCategoryRow => !!row);
    return {
      count: rows.reduce((sum, row) => sum + row.count, 0),
      changeCents: rows.reduce((sum, row) => sum + row.changeCents, 0),
      isNew: rows.length > 0 && rows.every((row) => row.isNew),
    };
  };
  const subline = (count: number, changeCents: number, isNew: boolean) => {
    const base = `${count} expense${count === 1 ? "" : "s"}`;
    if (!previousLabel) return base;
    if (isNew) return `${base} · new`;
    if (changeCents === 0) return `${base} · same vs ${previousLabel}`;
    // Compact: whole units when exact, so the subline stays one line
    // on a phone (#150); exact amounts sit in the amount column.
    const amount =
      Math.abs(changeCents) % minorPerMajor(currency) === 0
        ? `${currency} ${(Math.abs(changeCents) / minorPerMajor(currency)).toLocaleString("en-US")}`
        : formatMoney(Math.abs(changeCents), currency);
    return `${base} · ${changeCents > 0 ? "up" : "down"} ${amount} vs ${previousLabel}`;
  };

  const selectedNames = selectedPart
    ? selectedPart.constituents
    : selectedConstituent
      ? [selectedConstituent]
      : null;
  const listEntries = selectedNames
    ? entries.filter((entry) => selectedNames.includes(entry.category))
    : showAllPeriod
      ? entries
      : entries.filter((entry) => topEntryIds.includes(entry.id))
          .sort((a, b) => topEntryIds.indexOf(a.id) - topEntryIds.indexOf(b.id));
  const dayEntries = day ? entries.filter((entry) => entry.date === day) : [];
  const dayLabel = day ? heatmap.find((d) => d.key === day)?.label : null;
  const dayTotal = dayEntries.reduce((sum, entry) => sum + entry.cents, 0);
  const listTitle = selectedPart
    ? `${selectedPart.label} expenses`
    : selectedConstituent
      ? `${selectedConstituent} expenses`
      : showAllPeriod
        ? "All expenses"
        : "Top expenses";
  const listTotal = selectedPart
    ? selectedPart.cents
    : selectedConstituent
      ? (categoryByName.get(selectedConstituent)?.cents ?? 0)
      : listEntries.reduce((sum, entry) => sum + entry.cents, 0);
  const maxHeat = Math.max(1, ...heatmap.map((d) => d.cents));
  // #242: multi-month grids mark month starts inside the cell so a
  // shaded day can be dated without counting rows.
  const heatmapSpansMonths = new Set(heatmap.map((d) => d.key.slice(0, 7))).size > 1;
  const biggestDay = biggestDayKey ? heatmap.find((d) => d.key === biggestDayKey) : null;

  const centerLabel = selectedPart
    ? { name: selectedPart.isOther ? "Other" : selectedPart.label, cents: selectedPart.cents, percent: selectedPart.percent }
    : selectedConstituent
      ? {
          name: selectedConstituent,
          cents: categoryByName.get(selectedConstituent)?.cents ?? 0,
          percent: categoryByName.get(selectedConstituent)?.percent ?? 0,
        }
      : null;

  return (
    <>
      <section aria-label="Where it went" className="min-w-0">
        <h2 className="mb-1 text-lg font-semibold">Where it went</h2>
        <p className="mb-3 text-sm text-neutral-500">
          Tap a slice or a category to see its expenses in the list below. Tap again to clear.
        </p>
        <Card className="px-5 py-5">
          <div className="flex min-w-0 flex-col items-center gap-5 sm:flex-row sm:items-start sm:gap-8">
            <div className="relative shrink-0" style={{ width: 192, height: 192 }} data-category-donut>
              <svg viewBox="0 0 64 64" className="h-full w-full" role="group" aria-label="Spending by category coin">
                {slices.map((slice, index) => {
                  const part = parts[index];
                  const isSelected =
                    selected === part.id || (part.isOther && selectedConstituent !== null);
                  const dimmed = selected !== null && !isSelected;
                  const mid = ((slice.start + slice.end) / 2) * Math.PI * 2 - Math.PI / 2;
                  const pop = isSelected && slices.length > 1 ? 2.2 : 0;
                  return (
                    <path
                      key={part.id}
                      d={donutSlicePath(slice.start, slice.end)}
                      fillRule="evenodd"
                      fill={part.isOther ? OTHER_CATEGORY_COLOR : categoryColor(part.label)}
                      fillOpacity={dimmed ? 0.28 : 1}
                      stroke="var(--color-white)"
                      strokeWidth={slices.length > 1 ? 1.5 : 0}
                      transform={`translate(${Math.cos(mid) * pop} ${Math.sin(mid) * pop})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      aria-label={`${part.label}: ${formatMoney(part.cents, currency)}, ${part.percent}%. ${selected === part.id ? "Tap to clear the filter." : "Tap to filter the expense list."}`}
                      className="cursor-pointer transition-opacity focus:outline-none focus-visible:stroke-neutral-800"
                      onClick={() => togglePart(part.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          togglePart(part.id);
                        }
                      }}
                    />
                  );
                })}
              </svg>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                {centerLabel ? (
                  <button
                    type="button"
                    onClick={clearCategory}
                    aria-label={`Clear the ${centerLabel.name} filter, ${formatMoney(centerLabel.cents, currency)}`}
                    className="pointer-events-auto flex h-24 w-24 flex-col items-center justify-center rounded-full px-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                  >
                    <span className="block max-w-full truncate text-[11px] font-bold uppercase tracking-wide text-neutral-500">
                      {centerLabel.name}
                    </span>
                    <span
                      className="block whitespace-nowrap font-semibold leading-tight tracking-tight tabular-nums text-ink"
                      style={{ fontSize: coinPillFontSize(formatMoneySymbol(centerLabel.cents, currency), 109, 15, 0) }}
                    >
                      {formatMoneySymbol(centerLabel.cents, currency)}
                    </span>
                    <span className="block whitespace-nowrap text-[11px] font-semibold tabular-nums text-neutral-400">
                      {centerLabel.percent}%
                    </span>
                  </button>
                ) : (
                  <div className="flex h-24 w-24 flex-col items-center justify-center px-1 text-center">
                    <div className="max-w-full truncate text-[11px] font-bold uppercase tracking-wide text-neutral-500">
                      {periodLabel}
                    </div>
                    <div
                      className="whitespace-nowrap font-semibold leading-tight tracking-tight tabular-nums text-ink"
                      style={{ fontSize: coinPillFontSize(formatMoneySymbol(totalCents, currency), 109, 15, 0) }}
                    >
                      {formatMoneySymbol(totalCents, currency)}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="w-full min-w-0 flex-1">
              <div className="divide-y divide-neutral-100">
                {parts.map((part, index) => {
                  const stats = partStats(part);
                  const isSelected = selected === part.id;
                  return (
                    <div key={part.id} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => togglePart(part.id)}
                        aria-pressed={isSelected}
                        style={legendGrid}
                        className={`grid min-h-11 w-full items-start gap-2 rounded-lg px-1.5 py-2 text-left transition hover:bg-neutral-50 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 ${
                          isSelected
                            ? "bg-violet-50 ring-1 ring-violet-200"
                            : selected !== null && !(part.isOther && selectedConstituent !== null)
                              ? "opacity-55"
                              : ""
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="mt-1 h-3.5 w-3.5 shrink-0 rounded"
                          style={{ backgroundColor: part.isOther ? OTHER_CATEGORY_COLOR : categoryColor(part.label) }}
                        />
                        <span className="min-w-0">
                          <span
                            className="block truncate font-medium text-ink"
                            title={part.isOther ? part.label : undefined}
                          >
                            {part.isOther ? (
                              <>
                                Other ({part.otherCount})<span className="sr-only"> categories</span>
                              </>
                            ) : (
                              part.label
                            )}
                          </span>
                          <span className="block text-xs leading-snug tabular-nums text-neutral-500">
                            {subline(stats.count, stats.changeCents, stats.isNew)}
                          </span>
                        </span>
                        <span className="pt-0.5 text-right text-[13px] tabular-nums text-neutral-400">
                          {part.percent}%
                        </span>
                        <span className="whitespace-nowrap pt-0.5 text-right font-semibold tabular-nums text-ink">
                          {formatMoney(part.cents, currency)}
                        </span>
                      </button>
                      {part.isOther && otherExpanded && (
                        <div className="mb-1 ml-7 divide-y divide-neutral-100 border-l border-neutral-100 pl-2">
                          {part.constituents.map((name) => {
                            const row = categoryByName.get(name);
                            if (!row) return null;
                            const isConstituentSelected = selectedConstituent === name;
                            return (
                              <button
                                key={name}
                                type="button"
                                onClick={() => toggleConstituent(name)}
                                aria-pressed={isConstituentSelected}
                                style={legendGrid}
                                className={`grid min-h-11 w-full items-start gap-2 rounded-lg px-1.5 py-2 text-left transition hover:bg-neutral-50 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 ${
                                  isConstituentSelected
                                    ? "bg-violet-50 ring-1 ring-violet-200"
                                    : selectedConstituent !== null
                                      ? "opacity-55"
                                      : ""
                                }`}
                              >
                                <span
                                  aria-hidden="true"
                                  className="mt-1 h-3.5 w-3.5 shrink-0 rounded"
                                  style={{ backgroundColor: categoryColor(name) }}
                                />
                                <span className="min-w-0">
                                  <span className="block truncate font-medium text-ink">{name}</span>
                                  <span className="block text-xs leading-snug tabular-nums text-neutral-500">
                                    {subline(row.count, row.changeCents, row.isNew)}
                                  </span>
                                </span>
                                <span className="pt-0.5 text-right text-[13px] tabular-nums text-neutral-400">
                                  {row.percent}%
                                </span>
                                <span className="whitespace-nowrap pt-0.5 text-right font-semibold tabular-nums text-ink">
                                  {formatMoney(row.cents, currency)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>
      </section>

      <section aria-label={selected ? "Filtered expenses" : showAllPeriod ? "All expenses" : "Top expenses"} className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate text-lg font-semibold">{listTitle}</h2>
          {(selected || showAllPeriod) && (
            <>
              <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-violet-900">
                {listEntries.length} expense{listEntries.length === 1 ? "" : "s"} · {formatMoney(selected ? listTotal : totalCents, currency)} your share
              </span>
              {selected && (
                <button
                  type="button"
                  onClick={clearCategory}
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                >
                  Clear filter
                </button>
              )}
            </>
          )}
        </div>
        {listEntries.length === 0 ? (
          <p className="rounded-2xl bg-white px-4 py-4 text-sm text-neutral-500">
            No expenses match this filter in {periodLabel}.
          </p>
        ) : (
          <>
            <ExpenseRows
              key={`${selected ?? "top"}-${showAllPeriod ? "all" : "ranked"}`}
              entries={listEntries}
              currency={currency}
              markDates
            />
            {!selected && entries.length > topEntryIds.length && (
              <button
                type="button"
                onClick={() => setShowAllPeriod((current) => !current)}
                aria-expanded={showAllPeriod}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
              >
                {showAllPeriod
                  ? "Show top expenses only"
                  : `Show all ${entries.length} expenses in ${periodLabel}`}
              </button>
            )}
          </>
        )}
      </section>

      {story}
      {overTime}

      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        <section aria-label="Spending rhythm" className={`min-w-0 ${day ? "lg:col-span-2" : ""}`}>
          <h2 className="mb-1 text-lg font-semibold">
            Spending rhythm{heatmapLabel === "the last 12 weeks" ? " · last 12 weeks" : ""}
          </h2>
          <p className="mb-3 max-w-[26rem] text-sm text-neutral-500">
            {periodLabel === "All time" ? "All time totals above cover every expense. This calendar shows the last 12 weeks. " : ""}
            Your share each day in {heatmapLabel}. Tap a day to see its expenses right here; tap again to clear.
            {heatmap.some((d) => d.isToday) ? " The dotted day is today." : ""}
            {heatmap.some((d) => d.isFuture) ? " Faded days are still ahead." : ""}
            {biggestDay && (
              <>
                {" "}Biggest day{heatmapLabel === "the last 12 weeks" ? " in the last 12 weeks" : ""}:{" "}
                <span className="font-semibold text-ink">{biggestDay.label}</span>,{" "}
                <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                  {formatMoney(biggestDay.cents, currency)}
                </span>
                .
              </>
            )}
          </p>
          <Card className="px-5 py-4">
           <div className={day ? "grid min-w-0 gap-x-6 gap-y-3 lg:grid-cols-[23.375rem_minmax(0,1fr)]" : ""}>
            <div className="order-1 grid w-full max-w-[23.375rem] grid-cols-7 gap-1.5" role="group" aria-label={`Daily spending in ${heatmapLabel}`}>
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
                <div key={d} aria-hidden="true" className="pb-0.5 text-center text-[11px] font-semibold text-neutral-400">
                  {d}
                </div>
              ))}
              {heatmap.length > 0 &&
                Array.from({ length: new Date(heatmap[0].key + "T12:00:00Z").getUTCDay() }).map((_, i) => (
                  <span key={`pad-${i}`} aria-hidden="true" />
                ))}
              {heatmap.map((d, dayIndex) => {
                const shade =
                  d.cents === 0
                    ? "var(--color-neutral-100)"
                    : HEAT_SHADES[Math.min(HEAT_SHADES.length - 1, Math.floor((d.cents / maxHeat) * HEAT_SHADES.length))];
                const isBiggest = biggestDayKey === d.key;
                const cellClass = `relative flex aspect-square min-h-11 flex-col items-center justify-center rounded-lg text-[11px] font-semibold tabular-nums ${
                  isBiggest && day !== d.key ? "ring-2 ring-ink" : ""
                } ${day === d.key ? "ring-2 ring-violet-600 ring-offset-2 ring-offset-white" : ""}`;
                const inner = (
                  <>
                    {heatmapSpansMonths && (dayIndex === 0 || d.key.endsWith("-01")) && (
                      <span data-rhythm-month aria-hidden="true" className="text-[9px] font-bold uppercase leading-none tracking-wide">
                        {MONTH_SHORT[Number(d.key.slice(5, 7)) - 1]}
                      </span>
                    )}
                    <span>{Number(d.key.slice(8, 10))}</span>
                    {d.isToday && (
                      <span aria-hidden="true" className="mt-0.5 h-1.5 w-1.5 rounded-full bg-violet-700" />
                    )}
                  </>
                );
                if (d.isFuture) {
                  return (
                    <span
                      key={d.key}
                      aria-disabled="true"
                      aria-label={`${d.label}: future`}
                      title={`${d.label}: future`}
                      className={`${cellClass} opacity-40`}
                      style={{ backgroundColor: shade, color: "var(--color-neutral-500)" }}
                    >
                      {inner}
                    </span>
                  );
                }
                return (
                  <button
                    key={d.key}
                    type="button"
                    data-rhythm-day={d.key}
                    onClick={() => toggleDay(d.key)}
                    aria-label={`${d.label}: ${formatMoney(d.cents, currency)}${d.isToday ? " (today)" : ""}${isBiggest ? " (biggest day)" : ""}`}
                    aria-pressed={day === d.key}
                    title={`${d.label}: ${formatMoney(d.cents, currency)}${d.isToday ? " (today)" : ""}`}
                    className={`${cellClass} transition hover:ring-2 hover:ring-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 ${
                      !d.inRange ? "opacity-40" : ""
                    }`}
                    style={{ backgroundColor: shade, color: d.cents / maxHeat > 0.45 ? "#FFFFFF" : "#44403C" }}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          {day && (
            <section
              aria-label={`Expenses on ${dayLabel}`}
              data-rhythm-day-panel
              className="order-2 min-w-0 border-t border-neutral-100 pt-3 lg:row-span-2 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
            >
              <div aria-live="polite">
               <div className="flex items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate text-base font-semibold">Expenses on {dayLabel}</h3>
                <button
                  type="button"
                  onClick={closeDay}
                  aria-label={`Close expenses on ${dayLabel}`}
                  className="ml-auto inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-sm font-semibold text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                >
                  Close
                </button>
               </div>
               <span className="mt-1 inline-block rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-violet-900">
                 {dayEntries.length} expense{dayEntries.length === 1 ? "" : "s"} · {formatMoney(dayTotal, currency)} your share
               </span>
              </div>
              {dayEntries.length === 0 ? (
                <p className="flex min-h-[6rem] items-center text-sm text-neutral-500">
                  No expenses on {dayLabel} · {formatMoney(0, currency)} your share.
                </p>
              ) : (
                <ExpenseRows key={day} entries={dayEntries} currency={currency} />
              )}
            </section>
            )}
            <div className={`order-3 flex items-center gap-1.5 text-xs text-neutral-500 ${day ? "" : "mt-3"}`}>
              <span>Less</span>
              {["var(--color-neutral-100)", ...HEAT_SHADES].map((shade) => (
                <span key={shade} aria-hidden="true" className="h-3 w-3 rounded" style={{ backgroundColor: shade }} />
              ))}
              <span>More</span>
            </div>
           </div>
          </Card>
        </section>
        <div className={`min-w-0 ${day ? "lg:col-span-2" : ""}`}>{whoCovered}</div>
      </div>
    </>
  );
}
