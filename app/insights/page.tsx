import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getMyExpenses } from "@/lib/data";
import { formatCompactAmount, formatMoney } from "@/lib/format";
import { categoryCoinParts, myShareEntries, parseInsightsPeriod, summarizeInsights, trendMonthSelected, type InsightsPeriod } from "@/lib/insights";
import { SegmentedCoin, type SegmentedSlice } from "@/components/Coins";
import { coinSlices, monthCoinDiameter, neutralCategoryColor } from "@/lib/split-coin";
import { EditExpenseLink } from "@/components/EditExpenseLink";
import { Card } from "@/components/ui/ui";

export const dynamic = "force-dynamic";

const PERIODS: { value: InsightsPeriod; label: string }[] = [
  { value: "this-month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "6-months", label: "6 months" },
];

function deltaSentence(period: InsightsPeriod, deltaCents: number, currency: string): string {
  if (deltaCents === 0) {
    return period === "6-months" ? "Same as the previous 6 months." : "Same as the month before.";
  }
  const amount = formatMoney(Math.abs(deltaCents), currency);
  const direction = deltaCents > 0 ? "more" : "less";
  if (period === "this-month") return `${amount} ${direction} than last month.`;
  if (period === "last-month") return `${amount} ${direction} than the month before.`;
  return `${amount} ${direction} than the previous 6 months.`;
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const me = await requireUser();
  const period = parseInsightsPeriod((await searchParams).period);
  const currency = me.defaultCurrency;
  const expenses = await getMyExpenses(me.id);
  const summary = summarizeInsights(myShareEntries(expenses, me.id, currency), period);
  // Category coin: top three categories + Other, in true rank order
  // (#112), in neutral ink/gray shades (#114) — teal/orange mean
  // owed/owe and must not label neutral categories. Fill attaches to
  // identity, not position: Other is always mid-gray.
  const categoryParts = categoryCoinParts(summary.categories, 4);
  let namedRank = 0;
  const categorySlices: (SegmentedSlice & { label: string })[] = coinSlices(categoryParts).map((slice, i) => {
    const part = categoryParts[i];
    return {
      ...slice,
      label: part.label,
      fill: neutralCategoryColor(part.isOther ? 0 : namedRank++, part.isOther),
      opacity: 1,
    };
  });
  const maxMonthCents = Math.max(0, ...summary.monthlyTrend.map((m) => m.cents));
  // The trend spans six months regardless of the selected period, so an
  // empty period must not hide it when there is history to show (#110).
  // A brand-new user with no history keeps the clean empty card only.
  const hasTrendHistory = summary.monthlyTrend.some((month) => month.cents > 0);
  const selectedTrendMonth = summary.monthlyTrend.find((_, index) =>
    trendMonthSelected(period, index, summary.monthlyTrend.length),
  );
  const monthlyTrendSection = (
    <section aria-label="Monthly trend">
      <h2 className="mb-1 text-lg font-semibold">Six months of coins</h2>
      <p className="mb-3 text-sm text-neutral-500">
        Coin size is the month&rsquo;s spending.{" "}
        {selectedTrendMonth
          ? selectedTrendMonth.cents > 0
            ? `The solid coin is ${selectedTrendMonth.label}, the month you are viewing.`
            : `The ringed coin is ${selectedTrendMonth.label}, the month you are viewing.`
          : "All six coins are the months you are viewing; newer months are darker."}
        <span className="sm:hidden"> Amounts in {currency}, rounded.</span>
      </p>
      <Card className="px-5 py-5">
        <div
          className="flex items-end justify-between gap-2"
          role="img"
          aria-label={`Monthly spending: ${summary.monthlyTrend
            .map(
              (month, index) =>
                `${month.label}${trendMonthSelected(period, index, summary.monthlyTrend.length) ? " (selected period)" : ""} ${formatMoney(month.cents, currency)}`,
            )
            .join(", ")}.`}
        >
          {summary.monthlyTrend.map((month, index) => {
            const diameter = monthCoinDiameter(month.cents, maxMonthCents);
            const selected = trendMonthSelected(period, index, summary.monthlyTrend.length);
            const opacity = selected ? 1 : 0.3 + index * 0.11;
            return (
              <div key={month.key} data-selected={selected || undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1.5" title={`${month.label}: ${formatMoney(month.cents, currency)}`}>
                <svg
                  viewBox="0 0 64 64"
                  aria-hidden="true"
                  style={{ width: diameter, height: diameter }}
                >
                  <circle cx="32" cy="32" r="28" fill={month.cents > 0 ? "#2E2E2E" : "#D4D4D4"} fillOpacity={month.cents > 0 ? opacity : 1} />
                  {selected && <circle cx="32" cy="32" r="30.5" fill="none" stroke="#2E2E2E" strokeWidth="2.5" />}
                  <path
                    d="M 32 4 C 46 18 18 25 32 32 C 46 39 18 46 32 60"
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="3.2"
                    opacity={month.cents > 0 ? 0.85 : 1}
                  />
                </svg>
                <div className={`text-xs ${selected ? "font-bold text-ink" : "font-medium text-neutral-500"}`}>
                  <span className="sm:hidden">{month.shortLabel.slice(0, 1)}</span>
                  <span className="hidden sm:inline">{month.shortLabel}</span>
                </div>
                <div data-month-amount className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-neutral-600 sm:text-xs">
                  <span className="sm:hidden">{formatCompactAmount(month.cents)}</span>
                  <span className="hidden sm:inline">{formatMoney(month.cents, currency)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </section>
  );

  return (
    <div className="mx-auto max-w-[60rem] space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Insights</h1>
        <p className="mt-1 text-sm text-neutral-500">Your share of shared expenses.</p>
      </div>

      <nav aria-label="Insights period" className="grid grid-cols-3 rounded-xl bg-neutral-200/70 p-1 sm:inline-grid sm:min-w-[24rem]">
        {PERIODS.map((item) => (
          <Link
            key={item.value}
            href={item.value === "this-month" ? "/insights" : `/insights?period=${item.value}`}
            aria-current={period === item.value ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition md:min-h-10 ${
              period === item.value ? "bg-white text-ink shadow-sm" : "text-neutral-600 hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <section aria-label="Spending total">
        <div className="text-[32px] font-semibold leading-tight tracking-tight tabular-nums">
          {formatMoney(summary.totalCents, currency)}
        </div>
        <p className="mt-1 text-sm text-neutral-500">{deltaSentence(period, summary.deltaCents, currency)}</p>
      </section>

      {summary.totalCents === 0 ? (
        <>
          <Card>
            <p className="text-sm text-neutral-500">
              No shared spending in this period. <Link href="/expenses/new" className="font-semibold text-brand hover:underline">Add an expense</Link>
            </p>
          </Card>
          {hasTrendHistory && monthlyTrendSection}
        </>
      ) : (
        <>
          <section aria-label="Spending by category">
            <h2 className="mb-1 text-lg font-semibold">By category</h2>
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
                    <div className="text-[10px] font-bold uppercase tracking-widest text-neutral-400">Total</div>
                  </div>
                </SegmentedCoin>
                <div className="w-full min-w-0 flex-1">
                  <div className="divide-y divide-neutral-100">
                    {categorySlices.map((slice) => (
                      <div key={slice.id} className="flex min-h-11 items-center gap-3 py-1.5">
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 rounded"
                          style={{ backgroundColor: slice.fill, opacity: slice.opacity }}
                        />
                        <span className="min-w-0 flex-1 break-words font-medium text-ink">{slice.label}</span>
                        <span className="shrink-0 text-[13px] tabular-nums text-neutral-400">
                          {Math.round(slice.fraction * 100)}%
                        </span>
                        <span className="w-28 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                          {formatMoney(slice.cents, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                  {summary.categories.length > categoryParts.length && (
                    <details className="mt-2">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-brand hover:underline md:min-h-0 md:py-1">
                        All {summary.categories.length} categories
                      </summary>
                      <div className="divide-y divide-neutral-100">
                        {summary.categories.map((category) => (
                          <div key={category.name} className="flex min-h-11 items-center gap-3 py-1.5 text-sm">
                            <span className="min-w-0 flex-1 truncate text-ink">{category.name}</span>
                            <span className="shrink-0 tabular-nums text-neutral-400">{category.percent}%</span>
                            <span className="w-28 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink">
                              {formatMoney(category.cents, currency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            </Card>
          </section>

          {monthlyTrendSection}

          <section aria-label="Top expenses">
            <h2 className="mb-1 text-lg font-semibold">Top expenses</h2>
            <div className="divide-y divide-neutral-100">
              {summary.topExpenses.map((expense) => (
                <div key={expense.id} className="flex min-h-[52px] items-center gap-1 py-2 md:min-h-12">
                  <Link href={expense.href} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 transition hover:bg-neutral-50">
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-base font-medium sm:truncate">{expense.description}</span>
                      {/* Date pinned shrink-0 so it is always fully
                          visible on phones; category/where truncates
                          instead (#113). */}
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
                      <span className="block text-base font-semibold tabular-nums">{formatMoney(expense.cents, currency)}</span>
                      <span className="block text-[13px] text-neutral-400">your share</span>
                    </span>
                  </Link>
                  <EditExpenseLink expenseId={expense.id} />
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
