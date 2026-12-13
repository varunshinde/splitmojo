import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getMyExpenses } from "@/lib/data";
import { formatMoney } from "@/lib/format";
import { myShareEntries, parseInsightsPeriod, summarizeInsights, type InsightsPeriod } from "@/lib/insights";
import { MonthlyTrend, RankedAmountList } from "@/components/Charts";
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
        <Card>
          <p className="text-sm text-neutral-500">
            No shared spending in this period. <Link href="/expenses/new" className="font-semibold text-brand hover:underline">Add an expense</Link>
          </p>
        </Card>
      ) : (
        <>
          <section aria-label="Spending by category">
            <h2 className="mb-1 text-lg font-semibold">By category</h2>
            <RankedAmountList
              items={summary.categories}
              currency={currency}
              emptyText="No shared spending in this period."
              collapseAfter={5}
            />
          </section>

          <section aria-label="Monthly trend">
            <h2 className="mb-3 text-lg font-semibold">Monthly trend</h2>
            <MonthlyTrend data={summary.monthlyTrend} currency={currency} />
          </section>

          <section aria-label="Top expenses">
            <h2 className="mb-1 text-lg font-semibold">Top expenses</h2>
            <div className="divide-y divide-neutral-100">
              {summary.topExpenses.map((expense) => (
                <div key={expense.id} className="flex min-h-[52px] items-center gap-1 py-2 md:min-h-12">
                  <Link href={expense.href} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 transition hover:bg-neutral-50">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium">{expense.description}</span>
                      <span className="block truncate text-[13px] text-neutral-500">
                        {expense.category} · {expense.where} · {expense.date.toISOString().slice(0, 10)}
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
