import { cache } from "react";
import { prisma } from "./db";
import type { Prisma } from "./generated/prisma/client";
import { normalizePair } from "./friends";
import { groupWithWaiting, inviteeNames, openTo, partyExpenses, withInviteeNames } from "./expense-access";
import { HISTORY_TYPES, historyWords, QUIET_TYPES } from "./expense-history";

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

/** All expenses I participate in (paid by me, or I have a split), with
 *  splits. What a group recorded against me is not among them until I
 *  accept its invitation. */
export async function getMyExpenses(userId: string) {
  const rows = await prisma.expense.findMany({
    where: partyExpenses(userId),
    include: { splits: { include: { user: { select: publicUserSelect } } }, paidBy: { select: publicUserSelect }, group: groupWithWaiting },
    orderBy: { date: "desc" },
  });
  return withInviteeNames(userId, rows);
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
  const groups = await prisma.group.findMany({
    // N2: only groups I have ACCEPTED membership in — invitations are
    // listed separately (getGroupInvitations) and confer no access.
    where: { members: { some: { userId, status: "MEMBER" } } },
    include: { members: { include: { user: { select: publicUserSelect } } }, expenses: { include: { splits: true } }, settlements: true },
    orderBy: { createdAt: "desc" },
  });
  return Promise.all(groups.map((g) => withMemberNames(userId, g)));
}

/** N6: invited people by the address they were invited by. */
async function withMemberNames<G extends { members: { userId: string; status: string; user: { id: string; name: string; email: string } }[] }>(viewerId: string, group: G): Promise<G> {
  const label = await inviteeNames(viewerId, group.members);
  return { ...group, members: group.members.map((m) => ({ ...m, user: label(m.user) })) };
}

/** Lean group list (#157): id/name/currency + members only, no expense
 *  or settlement history. For pickers and settings, which never do
 *  balance math. Balance pages keep getMyGroups: group pool nets need
 *  expenses I am not a split participant in (#125). */
export async function getMyGroupSummaries(userId: string) {
  const groups = await prisma.group.findMany({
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
  return Promise.all(groups.map((g) => withMemberNames(userId, g)));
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
      where: { voidedAt: null, ...partyExpenses(userId) },
      include: { splits: { include: { user: { select: publicUserSelect } } }, paidBy: { select: publicUserSelect }, group: groupWithWaiting },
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
  return { expenses: await withInviteeNames(userId, expenses), settlements };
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
  const group = await prisma.group.findFirst({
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
      activities: { where: { type: { notIn: QUIET_TYPES } }, orderBy: { createdAt: "desc" }, take: 50 },
      tripPasses: true,
    },
  });
  if (!group) return null;
  const label = await inviteeNames(userId, group.members);
  return {
    ...group,
    members: group.members.map((m) => ({ ...m, user: label(m.user) })),
    expenses: group.expenses.map((e) => ({ ...e, paidBy: label(e.paidBy) })),
  };
}

const expenseInclude = {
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
} as const satisfies Prisma.ExpenseInclude;

async function findExpense(viewerId: string, where: Prisma.ExpenseWhereInput) {
  const expense = await prisma.expense.findFirst({ where, include: expenseInclude });
  return expense ? (await withInviteeNames(viewerId, [expense]))[0] : null;
}

/** An expense only if it involves me: I pay, I am in the split, or I added
 *  it. Otherwise null (callers 404). Everyone this returns an expense for
 *  may edit it. */
export async function getMyExpense(userId: string, expenseId: string) {
  return findExpense(userId, {
    id: expenseId,
    OR: [{ paidById: userId }, { splits: { some: { userId } } }, { createdById: userId }],
    AND: [openTo(userId)],
  });
}

/** An expense of a group I am in, whether or not it involves me. */
export async function getGroupExpense(userId: string, expenseId: string) {
  return findExpense(userId, { id: expenseId, group: { members: { some: { userId, status: "MEMBER" } } } });
}

/** An expense by id alone, for somebody who has just saved it: they may
 *  have taken themselves off it with that same save. */
export async function getSavedExpense(viewerId: string, expenseId: string) {
  return findExpense(viewerId, { id: expenseId });
}

/** Who added and changed an expense, newest first. */
export async function getExpenseHistory(viewerId: string, expenseId: string) {
  const rows = await prisma.activity.findMany({
    where: { expenseId, type: { in: HISTORY_TYPES } },
    include: { user: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
  });
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    actor: r.user,
    text: `${r.userId === viewerId ? "You" : (r.user?.name ?? "Someone")} ${historyWords(r)}`,
    createdAt: r.createdAt,
  }));
}
