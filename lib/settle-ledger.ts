import { prisma } from "./db";
import { areFriends } from "./data";
import { netBetween } from "./balances";
import { expenseToCurrency, settlementToCurrency } from "./convert";
import { convertCurrency, MAX_MINOR_UNITS } from "./currency";
import { allocatePaidAmounts, effectiveRateScaled, getRateQuote, quoteIsLiveFor } from "./live-rates";
import { scopeBreakdown } from "./scopes";

// What the website's settle form and the mobile API must agree on when a
// payment is recorded: who may settle with whom, how a balance splits
// into scopes (#125), and what a payment is worth in another currency
// (#126). One copy, so the two can never record different numbers.

/** Friends, people in a group with me, and people I share an expense
 *  history with. A stranger's guessed id is none of these. */
export async function canSettleWith(meId: string, otherId: string): Promise<boolean> {
  return (
    (await areFriends(meId, otherId)) ||
    !!(await prisma.groupMember.findFirst({
      where: {
        userId: meId,
        status: "MEMBER",
        group: { members: { some: { userId: otherId, status: "MEMBER" } } },
      },
    })) ||
    !!(await prisma.expense.findFirst({
      where: {
        OR: [
          { paidById: meId, splits: { some: { userId: otherId } } },
          { paidById: otherId, splits: { some: { userId: meId } } },
        ],
      },
    }))
  );
}

/** Every record that decides what two people owe each other, straight
 *  from the database: balances may have moved since a screen loaded. */
export async function loadPairLedger(meId: string, otherId: string) {
  const between = [
    { paidById: meId, splits: { some: { userId: otherId } } },
    { paidById: otherId, splits: { some: { userId: meId } } },
  ];
  const paidBetween = [
    { fromUserId: meId, toUserId: otherId },
    { fromUserId: otherId, toUserId: meId },
  ];
  const [groups, outsideExpenses, outsideSettlements] = await Promise.all([
    prisma.group.findMany({
      where: {
        members: { some: { userId: meId, status: "MEMBER" } },
        AND: { members: { some: { userId: otherId, status: "MEMBER" } } },
      },
      include: { expenses: { include: { splits: true } }, settlements: true },
      // Scope rows follow this order on the settle screen and in the
      // mobile API; without an orderBy Postgres may return the groups
      // in any order (CI run 277 flipped two rows and failed #288).
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.expense.findMany({ where: { groupId: null, OR: between }, include: { splits: true } }),
    prisma.settlement.findMany({ where: { groupId: null, OR: paidBetween } }),
  ]);
  return { groups, outsideExpenses, outsideSettlements };
}

export type PairLedger = Awaited<ReturnType<typeof loadPairLedger>>;

/** The scope breakdown of a pair's ledger, all in one currency. */
export function pairScopes(meId: string, otherId: string, ledger: PairLedger, currency: string) {
  return scopeBreakdown(
    meId,
    otherId,
    ledger.outsideExpenses.map((e) => expenseToCurrency(e, currency)),
    ledger.outsideSettlements.map((s) => settlementToCurrency(s, currency)),
    ledger.groups.map((g) => ({
      id: g.id,
      name: g.name,
      expenses: g.expenses.map((e) => expenseToCurrency(e, currency)),
      settlements: g.settlements.map((s) => settlementToCurrency(s, currency)),
    })),
  );
}

/** What is still open between two people in groups they no longer share.
 *  No settle plan covers it, so it can be shown but not settled. */
export async function unsharedGroupNet(meId: string, otherId: string, currency: string): Promise<number> {
  const notShared = {
    groupId: { not: null },
    NOT: {
      group: {
        members: { some: { userId: meId, status: "MEMBER" as const } },
        AND: { members: { some: { userId: otherId, status: "MEMBER" as const } } },
      },
    },
  };
  const [expenses, settlements] = await Promise.all([
    prisma.expense.findMany({
      where: {
        ...notShared,
        OR: [
          { paidById: meId, splits: { some: { userId: otherId } } },
          { paidById: otherId, splits: { some: { userId: meId } } },
        ],
      },
      include: { splits: true },
    }),
    prisma.settlement.findMany({
      where: {
        ...notShared,
        OR: [
          { fromUserId: meId, toUserId: otherId },
          { fromUserId: otherId, toUserId: meId },
        ],
      },
    }),
  ]);
  return netBetween(
    meId,
    otherId,
    expenses.map((e) => expenseToCurrency(e, currency)),
    settlements.map((s) => settlementToCurrency(s, currency)),
  );
}

export class PayInTooLarge extends Error {}

/** #126 paid-currency metadata for a payment about to be recorded. The
 *  client names only the currency; the rate and amounts come from the
 *  server's quote, so a tampered rate can never become a tampered
 *  record. Per-leg amounts sum exactly to the converted total. */
export async function payInQuote(ledgerCurrency: string, paidCurrency: string, legCents: number[]) {
  const quote = await getRateQuote();
  const totalLedger = legCents.reduce((a, b) => a + b, 0);
  const totalPaid = convertCurrency(totalLedger, ledgerCurrency, paidCurrency, quote.rates);
  if (!Number.isSafeInteger(totalPaid) || totalPaid > MAX_MINOR_UNITS) {
    throw new PayInTooLarge(
      `converted amount is too large to record in ${paidCurrency} — settle in ${ledgerCurrency} instead`,
    );
  }
  const live = quoteIsLiveFor(quote, ledgerCurrency, paidCurrency);
  return {
    paidCurrency,
    totalPaid,
    paidAmounts: allocatePaidAmounts(totalPaid, legCents),
    rateScaled: effectiveRateScaled(ledgerCurrency, paidCurrency, quote.rates),
    live,
    rateSource: live ? quote.source : "built-in estimate",
    rateDate: live ? quote.date : null,
  };
}

export type PayInQuote = Awaited<ReturnType<typeof payInQuote>>;

/** The settlement columns for one leg of a payment made in another
 *  currency; nothing when it was paid in the ledger currency. */
export function paidColumns(paid: PayInQuote | null, leg: number) {
  if (!paid) return {};
  return {
    paidCurrency: paid.paidCurrency,
    paidAmountInCents: paid.paidAmounts[leg],
    rateScaled: paid.rateScaled,
    rateSource: paid.rateSource,
    rateDate: paid.rateDate,
  };
}
