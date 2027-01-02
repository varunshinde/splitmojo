import { prisma } from "./db";
import { groupWithWaiting, partyExpenses, withInviteeNames } from "./expense-access";
import {
  SEARCH_CAPS,
  SEARCH_MIN_QUERY_LENGTH,
  buildSearchActions,
  matchesAllTokens,
  normalizeQuery,
  queryTokens,
  rankByName,
  rankExpenses,
  type SearchExpense,
  type SearchFriend,
  type SearchGroup,
  type SearchResults,
  EMPTY_SEARCH_RESULTS,
} from "./search";

// Server search for the global overlay, scoped strictly to the
// signed-in user's own data:
// - friends: ACCEPTED and PENDING friendships of the session user
//   (BLOCKED pairs never surface, in either direction);
// - groups: groups the user is a MEMBER of, plus unsuppressed
//   invitations (a suppressed invitation is never surfaced, R11);
// - expenses: expenses the user paid or has a split in.
// Identity always comes from the session (the caller passes the
// session user's id); the query text is the only client input.

export async function searchForUser(userId: string, rawQuery: unknown): Promise<SearchResults> {
  const query = normalizeQuery(rawQuery);
  if (query.length < SEARCH_MIN_QUERY_LENGTH) return EMPTY_SEARCH_RESULTS;
  // Multi-word queries match every token in any order (#120): the DB
  // fetch ANDs per-token contains (never OR, which would flood the
  // caps), and ranking keeps exact-phrase hits on top.
  const tokens = queryTokens(query);
  const tokenContains = (field: string) =>
    tokens.map((token) => ({ [field]: { contains: token, mode: "insensitive" as const } }));

  const [friendships, memberships, found] = await Promise.all([
    prisma.friendship.findMany({
      where: {
        status: { in: ["ACCEPTED", "PENDING"] },
        OR: [{ userAId: userId }, { userBId: userId }],
      },
      include: { userA: true, userB: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.groupMember.findMany({
      where: {
        userId,
        OR: [{ status: "MEMBER" }, { status: "INVITED", inviteSuppressed: false }],
        AND: tokens.map((token) => ({
          group: { name: { contains: token, mode: "insensitive" as const } },
        })),
      },
      include: { group: true },
      orderBy: { joinedAt: "desc" },
      take: 25,
    }),
    prisma.expense.findMany({
      where: {
        AND: [
          { voidedAt: null },
          // Participation scoping stays nested inside the AND (#120):
          // flattening this OR would leak other people's expenses.
          partyExpenses(userId),
          ...tokenContains("description"),
        ],
      },
      include: {
        paidBy: true,
        group: groupWithWaiting,
        // #257: only my own split row, for the exact "your share".
        splits: { where: { userId }, select: { amountOwedInCents: true } },
      },
      orderBy: { date: "desc" },
      take: 40,
    }),
  ]);

  const friendRows: SearchFriend[] = friendships
    .map((f) => {
      const other = f.userAId === userId ? f.userB : f.userA;
      return {
        id: other.id,
        name: other.name,
        email: other.email,
        pending: f.status === "PENDING",
        isPlaceholder: other.isPlaceholder,
      };
    })
    .filter((f) => matchesAllTokens([f.name, f.email], query));
  // Rank by name; an email-only match still shows, after name matches.
  const rankedFriends = rankByName(friendRows, query, SEARCH_CAPS.friends);
  const friends = [
    ...rankedFriends,
    ...friendRows.filter((f) => !rankedFriends.some((r) => r.id === f.id)),
  ].slice(0, SEARCH_CAPS.friends);

  const groupRows: SearchGroup[] = memberships.map((m) => ({
    id: m.group.id,
    name: m.group.name,
    invited: m.status === "INVITED",
  }));
  const groups = rankByName(groupRows, query, SEARCH_CAPS.groups);

  const expenses = await withInviteeNames(userId, found);
  const expenseRows: SearchExpense[] = expenses.map((e) => ({
    id: e.id,
    description: e.description,
    amountInCents: e.amountInCents,
    myShareInCents: e.splits[0]?.amountOwedInCents ?? null,
    currency: e.currency,
    date: e.date.toISOString().slice(0, 10),
    groupName: e.group?.name ?? null,
    paidByName: e.paidBy.name,
    paidByMe: e.paidById === userId,
    voided: !!e.voidedAt,
    hasReceipt: !!e.receiptId,
  }));
  const rankedExpenses = rankExpenses(expenseRows, query, SEARCH_CAPS.expenses);

  return {
    friends,
    groups,
    expenses: rankedExpenses,
    actions: buildSearchActions(query, friends, groups),
    // Matched rows in hand beyond each cap (#121). Groups/expenses are
    // fetched token-matched, so every fetched row is a real match.
    hasMore: {
      friends: friendRows.length > SEARCH_CAPS.friends,
      groups: groupRows.length > SEARCH_CAPS.groups,
      expenses: expenseRows.length > SEARCH_CAPS.expenses,
    },
  };
}
