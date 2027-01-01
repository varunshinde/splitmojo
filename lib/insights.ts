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
  paidById?: string;
  paidBy?: { id: string; name: string };
  splits: { userId: string; amountOwedInCents: number; user?: { id: string; name: string } }[];
}

export interface MyShareEntry {
  id: string;
  description: string;
  category: string;
  date: Date;
  cents: number;
  where: string;
  href: string;
  groupId: string | null;
  groupName: string | null;
  paidById: string | null;
  paidByName: string | null;
  /** Payer plus everyone with a positive split (Spent-with filter). */
  participants: { id: string; name: string }[];
  /** Others' shares on an expense I paid, converted (0 otherwise). */
  frontedForOthersCents: number;
  /** Source currency when cents was converted at built-in rates, else null (#146). */
  convertedFrom: string | null;
}

export interface RankedAmount {
  /** Stable identity when rows are people (#325): two members can
   *  share a display name and must never merge or share a key. */
  id?: string;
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
    const paidById = expense.paidById ?? expense.paidBy?.id ?? null;
    const participants = new Map<string, string>();
    if (paidById) participants.set(paidById, expense.paidBy?.name ?? "Someone");
    for (const split of expense.splits) {
      if (split.amountOwedInCents > 0) {
        participants.set(split.userId, split.user?.name ?? participants.get(split.userId) ?? "Someone");
      }
    }
    entries.push({
      id: expense.id,
      description: expense.description,
      category: expense.category,
      date: expense.date,
      cents: convertCurrency(mine.amountOwedInCents, expense.currency, currency),
      where: expense.group ? expense.group.name : "Friend expense",
      href: expense.group ? `/groups/${expense.group.id}?tab=expenses` : `/receipts/${expense.id}`,
      groupId: expense.group?.id ?? null,
      groupName: expense.group?.name ?? null,
      paidById,
      paidByName: expense.paidBy?.name ?? null,
      participants: [...participants.entries()].map(([id, name]) => ({ id, name })),
      convertedFrom: expense.currency === currency ? null : expense.currency,
      frontedForOthersCents:
        paidById === meId
          ? expense.splits
              .filter((split) => split.userId !== meId && split.amountOwedInCents > 0)
              .reduce((sum, split) => sum + convertCurrency(split.amountOwedInCents, expense.currency, currency), 0)
          : 0,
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

/**
 * Whole percents that always sum to exactly 100 (#146): floor each
 * share, then hand the leftover points to the largest remainders
 * (ties: larger amount first, then earlier index). Plain rounding
 * could display 99 or 101 next to a coin that visibly sums to all
 * of the money. All-zero input stays all-zero.
 */
export function largestRemainderPercents(centsList: number[]): number[] {
  const total = centsList.reduce((sum, cents) => sum + Math.max(0, cents), 0);
  if (total <= 0) return centsList.map(() => 0);
  const exact = centsList.map((cents) => (Math.max(0, cents) / total) * 100);
  const percents = exact.map((value) => Math.floor(value));
  let leftover = 100 - percents.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value), cents: centsList[index] }))
    .sort((a, b) => b.remainder - a.remainder || b.cents - a.cents || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    percents[index] += 1;
    leftover -= 1;
  }
  return percents;
}

function rankedCategories(entries: MyShareEntry[]): RankedAmount[] {
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.cents);
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const percents = largestRemainderPercents(sorted.map(([, cents]) => cents));
  return sorted.map(([name, cents], index) => ({ name, cents, percent: percents[index] }));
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
  // Cap at the viewer's today (#146): a future-dated expense in the
  // current month must not inflate the dashboard/API total while the
  // Insights page (range core, capped at today) excludes it — the
  // two surfaces have to agree. `now` is the viewer calendar date.
  const tomorrowStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + 86_400_000;
  const notFuture = (entry: MyShareEntry) => entry.date.getTime() < tomorrowStart;
  const currentEntries = entries.filter((entry) => inRange(entry, range.start, range.end) && notFuture(entry));
  const previousEntries = entries.filter((entry) => inRange(entry, range.previousStart, range.previousEnd));
  const totalCents = currentEntries.reduce((sum, entry) => sum + entry.cents, 0);
  const previousTotalCents = previousEntries.reduce((sum, entry) => sum + entry.cents, 0);

  const monthlyTrend = Array.from({ length: 6 }, (_, offset) => {
    const index = currentMonth - 5 + offset;
    const labels = monthLabel(index);
    return {
      ...labels,
      cents: entries
        .filter((entry) => monthIndex(entry.date) === index && notFuture(entry))
        .reduce((sum, entry) => sum + entry.cents, 0),
      isCurrent: index === currentMonth,
    };
  });

  const thisMonthEntries = entries.filter((entry) => monthIndex(entry.date) === currentMonth && notFuture(entry));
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
  /** Whole percent from the per-category allocation (#245): named
   *  parts carry their category's percent, Other sums its
   *  constituents, so legend/donut/story quote one figure. */
  percent: number;
  isOther: boolean;
  /** How many categories the Other aggregate combines (0 for named). */
  otherCount: number;
  /** Category names this part covers (itself, or the Other tail). */
  constituents: string[];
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
  // #245: percents are allocated once across every category. Carry
  // them through instead of re-allocating across grouped parts —
  // merging the tail changes remainder competition and a named
  // category could quote one percent in the legend and another in
  // the story card. Callers that pass no allocation (percents not
  // summing to 100) get one computed here over the full set.
  const allocated = positive.reduce((sum, category) => sum + category.percent, 0) === 100
    ? positive.map((category) => category.percent)
    : largestRemainderPercents(positive.map((category) => category.cents));
  const withPercent = positive.map((category, index) => ({ ...category, percent: allocated[index] }));
  if (withPercent.length <= maxSlices) {
    return withPercent.map((category) => ({
      id: category.name,
      label: category.name,
      cents: category.cents,
      percent: category.percent,
      isOther: false,
      otherCount: 0,
      constituents: [category.name],
    }));
  }
  const head = withPercent.slice(0, maxSlices - 1);
  const tail = withPercent.slice(maxSlices - 1);
  const parts: CategoryCoinPart[] = [
    ...head.map((category) => ({
      id: category.name,
      label: category.name,
      cents: category.cents,
      percent: category.percent,
      isOther: false,
      otherCount: 0,
      constituents: [category.name],
    })),
    {
      id: "__other__",
      label: `Other (${tail.length} categories)`,
      cents: tail.reduce((sum, category) => sum + category.cents, 0),
      percent: tail.reduce((sum, category) => sum + category.percent, 0),
      isOther: true,
      otherCount: tail.length,
      constituents: tail.map((category) => category.name),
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

// ---------------------------------------------------------------------
// Insights redesign (#124): range-based core beside the legacy summary
// above. Dashboard preview and /api/v1/insights keep the legacy
// periods untouched; the Insights page reads from here. One filtered
// entry set feeds every section, so hero = categories = bars =
// who-covered, in cents, under every period x Spent-with combination.
// Dates bucket as calendar dates (#146): expense dates are
// timezone-free calendar dates stored at UTC midnight, so UTC
// month/day math on them is calendar arithmetic that never shifts
// by viewer. The `now` arguments below must be the viewer's local
// calendar date (lib/viewer-time.ts viewerCalendarNow), not a raw
// instant — that is what makes "today / this month / elapsed days"
// follow the viewer's zone. Periods cap at today so a future-dated
// expense never inflates the current lens.

export type InsightsSelectionKind = "7d" | "30d" | "month" | "6m" | "all";

export interface InsightsSelection {
  kind: InsightsSelectionKind;
  /** YYYY-MM when kind is "month". */
  month: string | null;
}

export type SpentWith =
  | { type: "everyone" }
  | { type: "person"; id: string }
  | { type: "group"; id: string };

const DAY_MS = 86_400_000;

function utcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function monthKeyOf(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

export function currentMonthKey(now = new Date()): string {
  return monthKeyOf(now.getUTCFullYear(), now.getUTCMonth());
}

export function shiftMonthKey(key: string, delta: number): string {
  const [year, month] = key.split("-").map(Number);
  const index = year * 12 + (month - 1) + delta;
  return monthKeyOf(Math.floor(index / 12), index % 12);
}

export function monthKeyLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/**
 * Parse the Insights URL lens. Legacy values keep working:
 * this-month / last-month become the month stepper on that month,
 * 6-months becomes 6m. Anything invalid falls back to the current
 * month; a future month clamps to the current month.
 */
export function parseInsightsSelection(
  period: string | undefined,
  month: string | undefined,
  now = new Date(),
): InsightsSelection {
  const current = currentMonthKey(now);
  if (period === "7d" || period === "30d" || period === "6m" || period === "all") {
    return { kind: period, month: null };
  }
  if (period === "6-months") return { kind: "6m", month: null };
  if (period === "last-month") return { kind: "month", month: shiftMonthKey(current, -1) };
  if (period === "month" && month && /^\d{4}-\d{2}$/.test(month)) {
    const [year, mon] = month.split("-").map(Number);
    if (year >= 2000 && mon >= 1 && mon <= 12) {
      return { kind: "month", month: month > current ? current : month };
    }
  }
  return { kind: "month", month: current };
}

export interface InsightsRange {
  selection: InsightsSelection;
  /** Inclusive start, exclusive end (UTC ms). */
  start: number;
  end: number;
  previousStart: number | null;
  previousEnd: number | null;
  label: string;
  previousLabel: string | null;
  /** Denominator for the daily average (elapsed days when partial). */
  dayCount: number;
  isPartial: boolean;
}

export function resolveInsightsRange(
  selection: InsightsSelection,
  entries: MyShareEntry[],
  now = new Date(),
): InsightsRange {
  const today = utcDayStart(now);
  const tomorrow = today + DAY_MS;
  if (selection.kind === "7d" || selection.kind === "30d") {
    const days = selection.kind === "7d" ? 7 : 30;
    const start = today - (days - 1) * DAY_MS;
    return {
      selection, start, end: tomorrow,
      previousStart: start - days * DAY_MS, previousEnd: start,
      label: `Last ${days} days`, previousLabel: `the ${days} days before`,
      dayCount: days, isPartial: false,
    };
  }
  if (selection.kind === "month") {
    const key = selection.month ?? currentMonthKey(now);
    const [year, mon] = key.split("-").map(Number);
    const start = Date.UTC(year, mon - 1, 1);
    const nextMonth = Date.UTC(year, mon, 1);
    const prevKey = shiftMonthKey(key, -1);
    const [py, pm] = prevKey.split("-").map(Number);
    const isCurrent = key === currentMonthKey(now);
    const previousStart = Date.UTC(py, pm - 1, 1);
    // #146 honest comparison: a partial current month compares against
    // the SAME elapsed days of the previous month (Dec 1-16 vs
    // Nov 1-16), never against the whole previous month.
    const elapsedDays = now.getUTCDate();
    return {
      selection, start, end: Math.min(nextMonth, tomorrow),
      previousStart,
      previousEnd: isCurrent ? Math.min(start, previousStart + elapsedDays * DAY_MS) : start,
      label: monthKeyLabel(key),
      previousLabel: isCurrent
        ? elapsedDays === 1
          ? `${MONTH_NAMES[pm - 1]} 1 so far`
          : `${MONTH_NAMES[pm - 1]} 1-${elapsedDays} so far`
        : monthKeyLabel(prevKey),
      dayCount: isCurrent ? elapsedDays : Math.round((nextMonth - start) / DAY_MS),
      isPartial: isCurrent,
    };
  }
  if (selection.kind === "6m") {
    const currentIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
    const startIndex = currentIndex - 5;
    const start = Date.UTC(Math.floor(startIndex / 12), startIndex % 12, 1);
    const prevIndex = currentIndex - 11;
    const previousStart = Date.UTC(Math.floor(prevIndex / 12), prevIndex % 12, 1);
    return {
      selection, start, end: tomorrow,
      // Same elapsed stretch, six months earlier (#146): the current
      // window ends today, so the previous one ends the same number
      // of days after its start instead of running a full 6 months.
      previousStart, previousEnd: previousStart + (tomorrow - start),
      label: "Last 6 months", previousLabel: "the same stretch 6 months earlier so far",
      dayCount: Math.max(1, Math.round((tomorrow - start) / DAY_MS)),
      isPartial: true,
    };
  }
  // all: from the first included expense; no previous period exists.
  const first = entries.length
    ? Math.min(...entries.map((entry) => utcDayStart(entry.date)))
    : today;
  return {
    selection, start: first, end: tomorrow,
    previousStart: null, previousEnd: null,
    label: "All time", previousLabel: null,
    dayCount: Math.max(1, Math.round((tomorrow - first) / DAY_MS)),
    isPartial: false,
  };
}

export function filterSpentWith(entries: MyShareEntry[], spentWith: SpentWith): MyShareEntry[] {
  if (spentWith.type === "everyone") return entries;
  if (spentWith.type === "group") return entries.filter((entry) => entry.groupId === spentWith.id);
  return entries.filter((entry) => entry.participants.some((person) => person.id === spentWith.id));
}

export interface InsightsCategoryRow {
  name: string;
  cents: number;
  percent: number;
  count: number;
  previousCents: number;
  changeCents: number;
  /** No spending in the previous period (and some now). */
  isNew: boolean;
}

export interface InsightsBucket {
  key: string;
  label: string;
  shortLabel: string;
  cents: number;
  previousCents: number;
  /** The bucket containing today / the viewed month. */
  isViewed: boolean;
  /** Entirely after today (#149): dimmed, no previous outline. */
  isFuture: boolean;
}

export interface WhoCoveredRow {
  id: string;
  name: string;
  isMe: boolean;
  cents: number;
  count: number;
}

export interface HeatmapDay {
  key: string;
  label: string;
  cents: number;
  inRange: boolean;
  /** After today (#149): shown dimmed, never tappable. */
  isFuture: boolean;
  isToday: boolean;
}

export interface InsightsRangeSummary {
  range: InsightsRange;
  totalCents: number;
  previousTotalCents: number | null;
  deltaCents: number | null;
  dailyAverageCents: number;
  expenseCount: number;
  categories: InsightsCategoryRow[];
  buckets: InsightsBucket[];
  whoCovered: WhoCoveredRow[];
  /** Others' shares on expenses I paid (not a balance). */
  frontedForOthersCents: number;
  heatmap: HeatmapDay[];
  heatmapLabel: string;
  biggestDay: HeatmapDay | null;
  topCategory: InsightsCategoryRow | null;
  sharedMost: { id: string; name: string; cents: number; count: number } | null;
  biggestJump: InsightsCategoryRow | null;
  /** Entries in range, newest first (expense list source). */
  entries: MyShareEntry[];
  topExpenses: MyShareEntry[];
  /** Source currencies converted into the display currency in the
   *  current or previous window, sorted (#146). Empty when every
   *  figure on the page is native-currency exact. */
  convertedFromCurrencies: string[];
  /** Any spending before the current window (#243): without it a
   *  delta against an empty previous window is the whole total and
   *  every category would read as new — comparison theater. */
  hasEarlierHistory: boolean;
  /** Most recent month with spending strictly before the range,
   *  from the Spent-with-filtered set (#358): an empty period can
   *  point at it instead of looking brand new. Null when the
   *  filtered set has nothing before the range. */
  lastActiveMonth: { key: string; label: string; cents: number; count: number } | null;
}

function bucketize(
  range: InsightsRange,
  current: MyShareEntry[],
  previous: MyShareEntry[],
  now: Date,
): InsightsBucket[] {
  const today = utcDayStart(now);
  const sumIn = (entries: MyShareEntry[], start: number, end: number) =>
    entries.reduce((sum, entry) => {
      const t = entry.date.getTime();
      return t >= start && t < end ? sum + entry.cents : sum;
    }, 0);
  const buckets: InsightsBucket[] = [];
  const { kind } = range.selection;

  if (kind === "7d") {
    for (let i = 0; i < 7; i++) {
      const start = range.start + i * DAY_MS;
      const d = new Date(start);
      buckets.push({
        key: `d${i}`,
        label: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`,
        shortLabel: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][d.getUTCDay()],
        cents: sumIn(current, start, start + DAY_MS),
        previousCents: range.previousStart === null ? 0 : sumIn(previous, range.previousStart + i * DAY_MS, range.previousStart + (i + 1) * DAY_MS),
        isViewed: start === today,
        isFuture: start > today,
      });
    }
    return buckets;
  }

  if (kind === "30d" || kind === "month") {
    // Weekly chunks from the range start; the previous period chunks
    // at the same offsets so dashed outlines align bucket-for-bucket.
    const totalDays = Math.round(((kind === "month"
      ? Date.UTC(new Date(range.start).getUTCFullYear(), new Date(range.start).getUTCMonth() + 1, 1)
      : range.end) - range.start) / DAY_MS);
    const chunks = Math.ceil(totalDays / 7);
    for (let i = 0; i < chunks; i++) {
      const start = range.start + i * 7 * DAY_MS;
      const end = Math.min(start + 7 * DAY_MS, range.end);
      const d = new Date(start);
      buckets.push({
        key: `w${i}`,
        label: `Week of ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`,
        shortLabel: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`,
        cents: sumIn(current, start, end),
        previousCents: range.previousStart === null
          ? 0
          : sumIn(previous, range.previousStart + i * 7 * DAY_MS, Math.min(range.previousStart + (i + 1) * 7 * DAY_MS, range.previousEnd ?? 0)),
        isViewed: today >= start && today < end,
        isFuture: start > today,
      });
    }
    return buckets;
  }

  // Monthly buckets for 6m / all (quarterly when all spans > 18 months).
  const startDate = new Date(range.start);
  const startIndex = startDate.getUTCFullYear() * 12 + startDate.getUTCMonth();
  const endIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const monthCount = Math.max(1, endIndex - startIndex + 1);
  const step = kind === "all" && monthCount > 18 ? 3 : 1;
  for (let index = startIndex; index <= endIndex; index += step) {
    const start = Date.UTC(Math.floor(index / 12), index % 12, 1);
    const end = Date.UTC(Math.floor((index + step) / 12), (index + step) % 12, 1);
    const labels = monthLabel(index);
    const prevIndex = index - (kind === "6m" ? 6 : step);
    const prevStart = Date.UTC(Math.floor(prevIndex / 12), prevIndex % 12, 1);
    const prevEnd = Date.UTC(Math.floor((prevIndex + step) / 12), (prevIndex + step) % 12, 1);
    buckets.push({
      key: labels.key,
      label: step === 3 ? `Q${Math.floor((index % 12) / 3) + 1} ${Math.floor(index / 12)}` : labels.label,
      shortLabel: labels.shortLabel,
      cents: sumIn(current, Math.max(start, range.start), Math.min(end, range.end)),
      previousCents: range.previousStart === null
        ? 0
        : sumIn(previous, Math.max(prevStart, range.previousStart), Math.min(prevEnd, range.previousEnd ?? prevEnd)),
      isViewed: kind === "6m" ? index === endIndex : today >= start && today < end,
      isFuture: start > today,
    });
  }
  return buckets;
}

function heatmapDays(
  range: InsightsRange,
  current: MyShareEntry[],
  now: Date,
): { days: HeatmapDay[]; label: string } {
  const today = utcDayStart(now);
  let start: number;
  let end: number;
  let label: string;
  if (range.selection.kind === "month") {
    const d = new Date(range.start);
    start = range.start;
    end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    label = range.label;
  } else if (range.selection.kind === "7d" || range.selection.kind === "30d") {
    start = range.start;
    end = range.end;
    label = range.label.toLowerCase();
  } else {
    // 6m / all: the last 12 weeks, labeled as such.
    end = today + DAY_MS;
    start = end - 84 * DAY_MS;
    label = "the last 12 weeks";
  }
  const byDay = new Map<number, number>();
  for (const entry of current) {
    const day = utcDayStart(entry.date);
    byDay.set(day, (byDay.get(day) ?? 0) + entry.cents);
  }
  const days: HeatmapDay[] = [];
  for (let t = start; t < end; t += DAY_MS) {
    const d = new Date(t);
    days.push({
      key: d.toISOString().slice(0, 10),
      label: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
      cents: byDay.get(t) ?? 0,
      inRange: t >= range.start && t < range.end,
      isFuture: t > today,
      isToday: t === today,
    });
  }
  return { days, label };
}

export function summarizeInsightsRange(
  allEntries: MyShareEntry[],
  selection: InsightsSelection,
  spentWith: SpentWith,
  meId: string,
  now = new Date(),
): InsightsRangeSummary {
  const filtered = filterSpentWith(allEntries, spentWith);
  const range = resolveInsightsRange(selection, filtered, now);
  const inWindow = (entry: MyShareEntry, start: number, end: number) => {
    const t = entry.date.getTime();
    return t >= start && t < end;
  };
  const current = filtered.filter((entry) => inWindow(entry, range.start, range.end));
  const previous = range.previousStart === null || range.previousEnd === null
    ? []
    : filtered.filter((entry) => inWindow(entry, range.previousStart!, range.previousEnd!));
  const totalCents = current.reduce((sum, entry) => sum + entry.cents, 0);
  const previousTotalCents = range.previousStart === null
    ? null
    : previous.reduce((sum, entry) => sum + entry.cents, 0);

  const categoryMap = new Map<string, { cents: number; count: number; previousCents: number }>();
  for (const entry of current) {
    const row = categoryMap.get(entry.category) ?? { cents: 0, count: 0, previousCents: 0 };
    row.cents += entry.cents;
    row.count += 1;
    categoryMap.set(entry.category, row);
  }
  for (const entry of previous) {
    const row = categoryMap.get(entry.category) ?? { cents: 0, count: 0, previousCents: 0 };
    row.previousCents += entry.cents;
    categoryMap.set(entry.category, row);
  }
  const categoryEntries = [...categoryMap.entries()]
    .filter(([, row]) => row.cents > 0)
    .sort((a, b) => b[1].cents - a[1].cents || a[0].localeCompare(b[0]));
  const categoryPercents = largestRemainderPercents(categoryEntries.map(([, row]) => row.cents));
  // #243: "new" means first seen in this window while earlier
  // history exists — not merely absent from the like-for-like
  // previous window (a Nov 20 utilities expense made December
  // utilities "new" against a Nov 1-19 window). With no spending
  // before the window at all, nothing is tagged new.
  const hasEarlierHistory = filtered.some((entry) => entry.date.getTime() < range.start);
  const seenBeforeWindow = new Set(
    filtered.filter((entry) => entry.date.getTime() < range.start).map((entry) => entry.category),
  );
  const categories: InsightsCategoryRow[] = categoryEntries.map(([name, row], index) => ({
    name,
    cents: row.cents,
    percent: categoryPercents[index],
    count: row.count,
    previousCents: row.previousCents,
    changeCents: row.cents - row.previousCents,
    isNew: hasEarlierHistory && !seenBeforeWindow.has(name) && previousTotalCents !== null,
  }));

  const coveredMap = new Map<string, WhoCoveredRow>();
  for (const entry of current) {
    const id = entry.paidById ?? "unknown";
    const row = coveredMap.get(id) ?? {
      id,
      name: entry.paidById === meId ? "You" : entry.paidByName ?? "Someone",
      isMe: entry.paidById === meId,
      cents: 0,
      count: 0,
    };
    row.cents += entry.cents;
    row.count += 1;
    coveredMap.set(id, row);
  }
  const whoCovered = [...coveredMap.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));

  const sharedMap = new Map<string, { id: string; name: string; cents: number; count: number }>();
  for (const entry of current) {
    for (const person of entry.participants) {
      if (person.id === meId) continue;
      const row = sharedMap.get(person.id) ?? { id: person.id, name: person.name, cents: 0, count: 0 };
      row.cents += entry.cents;
      row.count += 1;
      sharedMap.set(person.id, row);
    }
  }
  const sharedMost = [...sharedMap.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name))[0] ?? null;

  const { days: heatmap, label: heatmapLabel } = heatmapDays(range, current, now);
  const biggestDay = heatmap.filter((day) => day.cents > 0).sort((a, b) => b.cents - a.cents)[0] ?? null;
  const sortedEntries = [...current].sort((a, b) => b.date.getTime() - a.date.getTime() || b.cents - a.cents);
  // #358: last active month before the range, filtered set only.
  const beforeRange = filtered.filter((entry) => entry.date.getTime() < range.start);
  const lastActiveMonth = (() => {
    if (beforeRange.length === 0) return null;
    const latest = Math.max(...beforeRange.map((entry) => entry.date.getTime()));
    const d = new Date(latest);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const inMonth = beforeRange.filter(
      (entry) => entry.date.getUTCFullYear() === d.getUTCFullYear() && entry.date.getUTCMonth() === d.getUTCMonth(),
    );
    return {
      key,
      label: monthKeyLabel(key),
      cents: inMonth.reduce((sum, entry) => sum + entry.cents, 0),
      count: inMonth.length,
    };
  })();

  return {
    range,
    totalCents,
    previousTotalCents,
    deltaCents: previousTotalCents === null ? null : totalCents - previousTotalCents,
    dailyAverageCents: Math.round(totalCents / Math.max(1, range.dayCount)),
    expenseCount: current.length,
    categories,
    buckets: bucketize(range, current, previous, now),
    whoCovered,
    frontedForOthersCents: current.reduce((sum, entry) => sum + entry.frontedForOthersCents, 0),
    heatmap,
    heatmapLabel,
    biggestDay,
    topCategory: categories[0] ?? null,
    sharedMost,
    // No previous period (All): a "jump" would compare against
    // nothing. Dedupe (#146): when the biggest jump IS the top
    // category, the top-category story already tells it — suppress
    // rather than repeat the same category in two cards.
    biggestJump: (() => {
      if (range.previousLabel === null || !hasEarlierHistory) return null;
      const jump = categories.filter((row) => row.changeCents > 0).sort((a, b) => b.changeCents - a.changeCents)[0] ?? null;
      return jump && categories[0] && jump.name === categories[0].name ? null : jump;
    })(),
    entries: sortedEntries,
    topExpenses: [...current].sort((a, b) => b.cents - a.cents || b.date.getTime() - a.date.getTime()).slice(0, 5),
    hasEarlierHistory,
    lastActiveMonth,
    convertedFromCurrencies: [
      ...new Set(
        [...current, ...previous]
          .map((entry) => entry.convertedFrom)
          .filter((code): code is string => code !== null),
      ),
    ].sort(),
  };
}

export interface SpentWithChoice {
  /** "group:<id>" or "person:<id>", the value of the `with` parameter. */
  value: string;
  kind: "group" | "person";
  id: string;
  name: string;
  /** Expenses across all time, not the current period. */
  count: number;
}

/** Everyone and every group I share an expense with, groups first, each
 *  by name. Built from all history so a choice never vanishes just
 *  because the current period is empty. */
export function spentWithChoices(entries: MyShareEntry[], meId: string): SpentWithChoice[] {
  const people = new Map<string, SpentWithChoice>();
  const groups = new Map<string, SpentWithChoice>();
  const add = (map: Map<string, SpentWithChoice>, kind: "group" | "person", id: string, name: string) => {
    const row = map.get(id) ?? { value: `${kind}:${id}`, kind, id, name, count: 0 };
    row.count += 1;
    map.set(id, row);
  };
  for (const entry of entries) {
    for (const person of entry.participants) {
      if (person.id !== meId) add(people, "person", person.id, person.name);
    }
    if (entry.groupId && entry.groupName) add(groups, "group", entry.groupId, entry.groupName);
  }
  const byName = (a: SpentWithChoice, b: SpentWithChoice) => a.name.localeCompare(b.name);
  return [...[...groups.values()].sort(byName), ...[...people.values()].sort(byName)];
}

/** Too sparse a period has no story to tell (#146). */
export function hasSpendingStory(summary: InsightsRangeSummary): boolean {
  return summary.expenseCount >= 3 && summary.categories.length >= 2;
}
