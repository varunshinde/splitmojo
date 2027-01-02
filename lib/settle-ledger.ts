import { prisma } from "./db";
import { openTo, pairExpenses } from "./expense-access";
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
 *  history with that both of us can see. A stranger's guessed id is none
 *  of these, and neither is someone who has yet to accept an invitation. */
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
      where: { AND: [pairExpenses(meId, otherId), openTo(otherId)] },
    }))
  );
}

/** Every record that decides what two people owe each other, straight
 *  from the database: balances may have moved since a screen loaded. */
export async function loadPairLedger(meId: string, otherId: string) {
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
      // Scope rows follow this order in the mobile API; without an
      // orderBy Postgres may return the groups in any order (CI
      // run 277 flipped two rows and failed #288).
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.expense.findMany({ where: { groupId: null, ...pairExpenses(meId, otherId) }, include: { splits: true } }),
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

/** What is open between two people in groups they are not both in, which
 *  no settle plan covers: it can be shown but not settled. `awaiting` is
 *  from my groups the other person is invited to, and settles there once
 *  they accept; `unshared` is from groups one of us has left. */
export async function openElsewhere(meId: string, otherId: string, currency: string) {
  const notShared = {
    groupId: { not: null },
    NOT: {
      group: {
        members: { some: { userId: meId, status: "MEMBER" as const } },
        AND: { members: { some: { userId: otherId, status: "MEMBER" as const } } },
      },
    },
  };
  const group = { select: { members: { where: { userId: { in: [meId, otherId] } }, select: { userId: true, status: true } } } };
  const [expenses, settlements] = await Promise.all([
    prisma.expense.findMany({ where: { AND: [notShared, pairExpenses(meId, otherId)] }, include: { splits: true, group } }),
    prisma.settlement.findMany({
      where: {
        ...notShared,
        OR: [
          { fromUserId: meId, toUserId: otherId },
          { fromUserId: otherId, toUserId: meId },
        ],
      },
      include: { group },
    }),
  ]);
  const isAwaiting = (row: (typeof expenses)[number] | (typeof settlements)[number]) => {
    const statusOf = (id: string) => row.group?.members.find((m) => m.userId === id)?.status;
    return statusOf(meId) === "MEMBER" && statusOf(otherId) === "INVITED";
  };
  const net = (awaiting: boolean) =>
    netBetween(
      meId,
      otherId,
      expenses.filter((e) => isAwaiting(e) === awaiting).map((e) => expenseToCurrency(e, currency)),
      settlements.filter((s) => isAwaiting(s) === awaiting).map((s) => settlementToCurrency(s, currency)),
    );
  return { awaiting: net(true), unshared: net(false) };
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
