import { cache } from "react";
import { prisma } from "./db";
import { normalizePair } from "./friends";

// Scoped data access: every helper here takes the SESSION user's id and only
// returns data that user is entitled to see. Pages/actions must never query
// by a client-supplied user id for identity.

/** Public user shape for hot paths (#157): never drag passwordHash,
 *  geo stamps, or storage quotas over the wire for every split
 *  participant, member, and settlement party. */
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  isPlaceholder: true,
  isPro: true,
} as const;

/** Request-scoped cache() (#157): dashboard asks for friendships twice
 *  (requests + friends) and the friends page three times in one render;
 *  dedupe to one query per request. Actions never call these helpers,
 *  so there is no read-after-write staleness inside a mutation. */
export const getFriendships = cache(async (userId: string) => {
  return prisma.friendship.findMany({
    where: { OR: [{ userAId: userId }, { userBId: userId }] },
    include: {
      userA: { select: publicUserSelect },
      userB: { select: publicUserSelect },
    },
    orderBy: { createdAt: "asc" },
  });
});

/** The other side of each of my friendships. */
export async function getFriends(userId: string) {
  const friendships = await getFriendships(userId);
  return friendships
    .filter((f) => f.status === "ACCEPTED")
    .map((f) => (f.userAId === userId ? f.userB : f.userA));
}

/** People I can split a friend expense with: ACCEPTED friends plus
 *  PENDING requests in either direction (a pending
 *  request no longer blocks splitting; acceptance can happen whenever).
 *  BLOCKED rows are excluded. `pending` flags rows not yet accepted. */
export async function getShareableFriends(userId: string) {
  const friendships = await getFriendships(userId);
  return friendships
    .filter((f) => f.status === "ACCEPTED" || f.status === "PENDING")
    .map((f) => ({
      user: f.userAId === userId ? f.userB : f.userA,
      pending: f.status === "PENDING",
    }));
}

/** Pending friend requests, split by direction (F1). */
export async function getFriendRequests(userId: string) {
  const friendships = await getFriendships(userId);
  const pending = friendships.filter((f) => f.status === "PENDING");
  const other = (f: (typeof pending)[number]) => (f.userAId === userId ? f.userB : f.userA);
  return {
    incoming: pending.filter((f) => f.requestedById !== userId).map(other),
    outgoing: pending.filter((f) => f.requestedById === userId).map(other),
  };
}

/** Users I have blocked (they are silently unable to re-add me). */
export async function getBlockedUsers(userId: string) {
  const friendships = await getFriendships(userId);
  return friendships
    .filter((f) => f.status === "BLOCKED" && f.blockedById === userId)
    .map((f) => (f.userAId === userId ? f.userB : f.userA));
}

export async function findFriendship(userId: string, otherId: string) {
  // A user has no friendship with themselves: reads are total so a
  // crafted self-id (accept/remove/settle) no-ops instead of crashing
  // on normalizePair's throw (ux-audit #65). Writers keep the throw.
  if (userId === otherId) return null;
  const [a, b] = normalizePair(userId, otherId);
  return prisma.friendship.findUnique({ where: { userAId_userBId: { userAId: a, userBId: b } } });
}

export async function areFriends(userId: string, otherId: string): Promise<boolean> {
  // Only an ACCEPTED friendship counts (F1): a pending request or a block
  // grants no expense/settlement rights.
  const f = await findFriendship(userId, otherId);
  return f?.status === "ACCEPTED";
}

/** Find a user by email or create a placeholder (shadow) account for them. */
export async function resolveUserByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing) return { user: existing, createdPlaceholder: false };
  const { placeholderName } = await import("./friends");
  const user = await prisma.user.create({
    data: { name: placeholderName(normalized), email: normalized, isPlaceholder: true, passwordHash: null },
  });
  return { user, createdPlaceholder: true };
}

/** All expenses I participate in (paid by me, or I have a split), with splits. */
export async function getMyExpenses(userId: string) {
  return prisma.expense.findMany({
    where: { OR: [{ paidById: userId }, { splits: { some: { userId } } }] },
    include: { splits: { include: { user: { select: publicUserSelect } } }, paidBy: { select: publicUserSelect }, group: { select: { id: true, name: true, baseCurrency: true } } },
    orderBy: { date: "desc" },
  });
}

/** All settlements I am a party to. */
export async function getMySettlements(userId: string) {
  return prisma.settlement.findMany({
    where: { OR: [{ fromUserId: userId }, { toUserId: userId }] },
    include: { fromUser: { select: publicUserSelect }, toUser: { select: publicUserSelect }, group: { select: { id: true, name: true, baseCurrency: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function getMyGroups(userId: string) {
  return prisma.group.findMany({
    // N2: only groups I have ACCEPTED membership in — invitations are
    // listed separately (getGroupInvitations) and confer no access.
    where: { members: { some: { userId, status: "MEMBER" } } },
    include: { members: { include: { user: { select: publicUserSelect } } }, expenses: { include: { splits: true } }, settlements: true },
    orderBy: { createdAt: "desc" },
  });
}

/** Lean group list (#157): id/name/currency + members only, no expense
 *  or settlement history. For pickers and settings, which never do
 *  balance math. Balance pages keep getMyGroups: group pool nets need
 *  expenses I am not a split participant in (#125). */
export async function getMyGroupSummaries(userId: string) {
  return prisma.group.findMany({
    where: { members: { some: { userId, status: "MEMBER" } } },
    select: {
      id: true,
      name: true,
      type: true,
      baseCurrency: true,
      members: { include: { user: { select: publicUserSelect } } },
    },
    orderBy: { createdAt: "desc" },
  });
}

/** Bounded activity feed records (#157): the feed renders the newest
 *  100 merged items, so at most 100 of each source can ever appear.
 *  Ordered by createdAt (the feed sort key), unlike getMyExpenses
 *  which orders by expense date for balance/history views. */
export async function getMyRecentActivityRecords(userId: string, take = 100) {
  const [expenses, settlements] = await Promise.all([
    prisma.expense.findMany({
      // #352: deleted expenses leave normal views; the deletion itself
      // is shown from Activity records instead of the expense row.
      where: { voidedAt: null, OR: [{ paidById: userId }, { splits: { some: { userId } } }] },
      include: { splits: { include: { user: { select: publicUserSelect } } }, paidBy: { select: publicUserSelect }, group: { select: { id: true, name: true, baseCurrency: true } } },
      orderBy: { createdAt: "desc" },
      take,
    }),
    prisma.settlement.findMany({
      where: { OR: [{ fromUserId: userId }, { toUserId: userId }] },
      include: { fromUser: { select: publicUserSelect }, toUser: { select: publicUserSelect }, group: { select: { id: true, name: true, baseCurrency: true } } },
      orderBy: { createdAt: "desc" },
      take,
    }),
  ]);
  return { expenses, settlements };
}

/** Groups I have been invited to but have not accepted yet (N2). */
export async function getGroupInvitations(userId: string) {
  const rows = await prisma.groupMember.findMany({
    // R11: suppressed invitations (blocked inviter) are never surfaced.
    where: { userId, status: "INVITED", inviteSuppressed: false },
    include: { group: { select: { id: true, name: true, type: true, baseCurrency: true } } },
    orderBy: { joinedAt: "desc" },
  });
  const inviterIds = [...new Set(rows.map((r) => r.invitedById).filter(Boolean))] as string[];
  const inviters = inviterIds.length
    ? await prisma.user.findMany({ where: { id: { in: inviterIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(inviters.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ group: r.group, invitedById: r.invitedById, invitedByName: r.invitedById ? nameOf.get(r.invitedById) ?? null : null }));
}

/** A group only if I am a member — otherwise null (callers 404). */
export async function getMyGroup(userId: string, groupId: string) {
  return prisma.group.findFirst({
    // R10/R11: a DECLINED or suppressed membership confers no access —
    // the group page must 404 for those rows exactly as if the row did
    // not exist (which is what declining used to mean).
    where: { id: groupId, members: { some: { userId, OR: [{ status: "MEMBER" }, { status: "INVITED", inviteSuppressed: false }] } } },
    include: {
      members: { include: { user: { select: publicUserSelect } } },
      // No items include (#157): the group page never renders expense
      // items; itemization lives on the edit/receipt surfaces.
      expenses: { include: { splits: true, paidBy: { select: publicUserSelect } }, orderBy: { date: "desc" } },
      settlements: { include: { fromUser: { select: publicUserSelect }, toUser: { select: publicUserSelect } }, orderBy: { createdAt: "desc" } },
      activities: { orderBy: { createdAt: "desc" }, take: 50 },
      tripPasses: true,
    },
  });
}

/** An expense only if I participate in it — otherwise null (callers 404). */
export async function getMyExpense(userId: string, expenseId: string) {
  return prisma.expense.findFirst({
    where: { id: expenseId, OR: [{ paidById: userId }, { splits: { some: { userId } } }] },
    include: {
      receipt: true,
      // #360: every attachment with its role, plus charge lines.
      receipts: { orderBy: { uploadedAt: "asc" } },
      charges: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
      // Entry order: cuid ids are time-sortable; without an orderBy the
      // database may return receipt items in any order (#337).
      items: { include: { assignedTo: { select: publicUserSelect } }, orderBy: { id: "asc" } },
      paidBy: { select: publicUserSelect },
      splits: { include: { user: { select: publicUserSelect } } },
      group: { include: { members: { include: { user: { select: publicUserSelect } } } } },
    },
  });
}
