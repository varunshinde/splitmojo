import { convertCurrency } from "./currency";

// Shared spending-insights computation. The lens is always the viewer's
// own share of shared expenses, converted into one display currency.
// Dashboard preview and the dedicated insights page both read from here
// so the numbers can never drift apart.

export type InsightsPeriod = "this-month" | "last-month" | "6-months";

export interface InsightExpenseInput {
  id: string;
  description: string;
  category: string;
  currency: string;
  date: Date;
  voidedAt: Date | null;
  group: { id: string; name: string } | null;
  splits: { userId: string; amountOwedInCents: number }[];
}

export interface MyShareEntry {
  id: string;
  description: string;
  category: string;
  date: Date;
  cents: number;
  where: string;
  href: string;
}

export interface RankedAmount {
  name: string;
  cents: number;
  percent: number;
}

export interface MonthAmount {
  key: string;
  label: string;
  shortLabel: string;
  cents: number;
  isCurrent: boolean;
}

export interface InsightsSummary {
  period: InsightsPeriod;
  totalCents: number;
  previousTotalCents: number;
  deltaCents: number;
  categories: RankedAmount[];
  topExpenses: MyShareEntry[];
  monthlyTrend: MonthAmount[];
  thisMonthTotalCents: number;
  thisMonthTopCategory: RankedAmount | null;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function myShareEntries(
  expenses: InsightExpenseInput[],
  meId: string,
  currency: string,
): MyShareEntry[] {
  const entries: MyShareEntry[] = [];
  for (const expense of expenses) {
    if (expense.voidedAt) continue;
    const mine = expense.splits.find((split) => split.userId === meId);
    if (!mine || mine.amountOwedInCents <= 0) continue;
    entries.push({
      id: expense.id,
      description: expense.description,
      category: expense.category,
      date: expense.date,
      cents: convertCurrency(mine.amountOwedInCents, expense.currency, currency),
      where: expense.group ? expense.group.name : "Friend expense",
      href: expense.group ? `/groups/${expense.group.id}?tab=expenses` : `/receipts/${expense.id}`,
    });
  }
  return entries;
}

function monthIndex(date: Date): number {
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function monthLabel(index: number): { label: string; shortLabel: string; key: string } {
  const year = Math.floor(index / 12);
  const month = index % 12;
  return {
    key: `${year}-${String(month + 1).padStart(2, "0")}`,
    label: `${MONTH_NAMES[month]} ${year}`,
    shortLabel: MONTH_NAMES[month],
  };
}

function periodRange(period: InsightsPeriod, currentMonth: number): { start: number; end: number; previousStart: number; previousEnd: number } {
  if (period === "last-month") {
    return { start: currentMonth - 1, end: currentMonth - 1, previousStart: currentMonth - 2, previousEnd: currentMonth - 2 };
  }
  if (period === "6-months") {
    return { start: currentMonth - 5, end: currentMonth, previousStart: currentMonth - 11, previousEnd: currentMonth - 6 };
  }
  return { start: currentMonth, end: currentMonth, previousStart: currentMonth - 1, previousEnd: currentMonth - 1 };
}

function rankedCategories(entries: MyShareEntry[]): RankedAmount[] {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.cents);
  const total = [...totals.values()].reduce((sum, cents) => sum + cents, 0);
  return [...totals.entries()]
    .map(([name, cents]) => ({ name, cents, percent: total > 0 ? Math.round((cents / total) * 100) : 0 }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
}

export function summarizeInsights(
  entries: MyShareEntry[],
  period: InsightsPeriod,
  now = new Date(),
): InsightsSummary {
  const currentMonth = monthIndex(now);
  const range = periodRange(period, currentMonth);
  const inRange = (entry: MyShareEntry, start: number, end: number) => {
    const index = monthIndex(entry.date);
    return index >= start && index <= end;
  };
  const currentEntries = entries.filter((entry) => inRange(entry, range.start, range.end));
  const previousEntries = entries.filter((entry) => inRange(entry, range.previousStart, range.previousEnd));
  const totalCents = currentEntries.reduce((sum, entry) => sum + entry.cents, 0);
  const previousTotalCents = previousEntries.reduce((sum, entry) => sum + entry.cents, 0);

  const monthlyTrend = Array.from({ length: 6 }, (_, offset) => {
    const index = currentMonth - 5 + offset;
    const labels = monthLabel(index);
    return {
      ...labels,
      cents: entries
        .filter((entry) => monthIndex(entry.date) === index)
        .reduce((sum, entry) => sum + entry.cents, 0),
      isCurrent: index === currentMonth,
    };
  });

  const thisMonthEntries = entries.filter((entry) => monthIndex(entry.date) === currentMonth);
  const thisMonthCategories = rankedCategories(thisMonthEntries);

  return {
    period,
    totalCents,
    previousTotalCents,
    deltaCents: totalCents - previousTotalCents,
    categories: rankedCategories(currentEntries),
    topExpenses: [...currentEntries].sort((a, b) => b.cents - a.cents || b.date.getTime() - a.date.getTime()).slice(0, 5),
    monthlyTrend,
    thisMonthTotalCents: thisMonthEntries.reduce((sum, entry) => sum + entry.cents, 0),
    thisMonthTopCategory: thisMonthCategories[0] ?? null,
  };
}

export interface CategoryCoinPart {
  id: string;
  label: string;
  cents: number;
  isOther: boolean;
  /** How many categories the Other aggregate combines (0 for named). */
  otherCount: number;
}

/**
 * Category coin parts in true rank order (#112): the top categories
 * keep their identity, the tail merges into "Other (N categories)",
 * and the aggregate sorts into its rank position instead of pinning
 * last — a legend row below a smaller row reads as a ranking error.
 * Ties put the named category before the aggregate.
 */
export function categoryCoinParts(categories: RankedAmount[], maxSlices = 4): CategoryCoinPart[] {
  const positive = categories.filter((category) => category.cents > 0);
  if (positive.length <= maxSlices) {
    return positive.map((category) => ({
      id: category.name,
      label: category.name,
      cents: category.cents,
      isOther: false,
      otherCount: 0,
    }));
  }
  const head = positive.slice(0, maxSlices - 1);
  const tail = positive.slice(maxSlices - 1);
  const parts: CategoryCoinPart[] = [
    ...head.map((category) => ({
      id: category.name,
      label: category.name,
      cents: category.cents,
      isOther: false,
      otherCount: 0,
    })),
    {
      id: "__other__",
      label: `Other (${tail.length} categories)`,
      cents: tail.reduce((sum, category) => sum + category.cents, 0),
      isOther: true,
      otherCount: tail.length,
    },
  ];
  return parts.sort(
    (a, b) => b.cents - a.cents || Number(a.isOther) - Number(b.isOther) || a.label.localeCompare(b.label),
  );
}

/**
 * Which trend month the selected period is viewing (#111): the last
 * coin for this month, the second-to-last for last month, and none
 * for 6 months — that period is the whole trend, so no single month
 * is crowned.
 */
export function trendMonthSelected(period: InsightsPeriod, index: number, trendLength: number): boolean {
  if (period === "this-month") return index === trendLength - 1;
  if (period === "last-month") return index === trendLength - 2;
  return false;
}

export function parseInsightsPeriod(value: string | undefined): InsightsPeriod {
  return value === "last-month" || value === "6-months" ? value : "this-month";
}
