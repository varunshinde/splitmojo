import { prisma } from "./db";
import {
  SEARCH_CAPS,
  SEARCH_MIN_QUERY_LENGTH,
  buildSearchActions,
  normalizeQuery,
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
  const contains = { contains: query, mode: "insensitive" as const };

  const [friendships, memberships, expenses] = await Promise.all([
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
        group: { name: contains },
      },
      include: { group: true },
      orderBy: { joinedAt: "desc" },
      take: 25,
    }),
    prisma.expense.findMany({
      where: {
        AND: [
          { OR: [{ paidById: userId }, { splits: { some: { userId } } }] },
          { description: contains },
        ],
      },
      include: { paidBy: true, group: true },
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
    .filter(
      (f) =>
        f.name.toLowerCase().includes(query.toLowerCase()) ||
        f.email.toLowerCase().includes(query.toLowerCase()),
    );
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

  const expenseRows: SearchExpense[] = expenses.map((e) => ({
    id: e.id,
    description: e.description,
    amountInCents: e.amountInCents,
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
  };
}
