import type { Prisma } from "./generated/prisma/client";
import { isBlockedWithAny } from "./blocks";
import { prisma } from "./db";

// Who may see, edit and be put on an expense. One copy for the website's
// server actions and the mobile API, so the two can never disagree.
//
// - Everyone an expense involves may edit all of it: the payer, the people
//   in the split, and whoever added it. Deleting stays with the payer and
//   the people in the split.
// - Someone invited but not in yet can be put on an expense straight away:
//   a pending friend, or a person invited to the group. The people already
//   there see the amount at once.
// - The invited person sees only the invitation to a group until they
//   accept it. Then everything recorded against them is theirs.

export interface ExpenseParties {
  paidById: string;
  createdById?: string | null;
  splits: { userId: string }[];
}

/** In the split or paying: the people an expense moves money for. */
export function isParty(userId: string, expense: ExpenseParties): boolean {
  return expense.paidById === userId || expense.splits.some((s) => s.userId === userId);
}

export function mayEditExpense(userId: string, expense: ExpenseParties): boolean {
  return isParty(userId, expense) || expense.createdById === userId;
}

interface WithGroup {
  groupId: string | null;
  group?: { members: { userId: string; status: string }[] } | null;
}

/** A group's expense is changed by people in the group. */
export function inItsGroup(userId: string, expense: WithGroup): boolean {
  return !expense.groupId || !!expense.group?.members.some((m) => m.userId === userId && m.status === "MEMBER");
}

/** May add photos, items and a tip. Someone who left the group keeps only
 *  what they always had: managing the bills they paid. */
export function mayManageBill(userId: string, expense: ExpenseParties & WithGroup): boolean {
  return expense.paidById === userId || (mayEditExpense(userId, expense) && inItsGroup(userId, expense));
}

// ------------------------------------------------------------- visibility

/** A group whose invitation this person has not accepted stays closed to
 *  them, its expenses included. Someone who was in the group before keeps
 *  the history they already had, even while invited back. */
export function groupOpenTo(userId: string): Prisma.GroupWhereInput {
  return {
    OR: [
      { members: { none: { userId, status: { in: ["INVITED", "DECLINED"] } } } },
      { activities: { some: { userId, type: { in: ["group_created", "member_joined", "member_left"] } } } },
    ],
  };
}

/** Outside groups, or in a group that is open to this person. Goes in an
 *  AND beside a caller's own OR. */
export function openTo(userId: string) {
  return { OR: [{ groupId: null }, { group: groupOpenTo(userId) }] };
}

/** Expenses this person pays for or shares, and may see. */
export function partyExpenses(userId: string): Prisma.ExpenseWhereInput {
  return { OR: [{ paidById: userId }, { splits: { some: { userId } } }], AND: [openTo(userId)] };
}

/** Expenses two people are both part of through one of them paying. */
export function pairExpenses(meId: string, otherId: string): Prisma.ExpenseWhereInput {
  return {
    OR: [
      { paidById: meId, splits: { some: { userId: otherId } } },
      { paidById: otherId, splits: { some: { userId: meId } } },
    ],
    AND: [openTo(meId)],
  };
}

// -------------------------------------------------- who can be on an expense

export interface ExpenseScope {
  /** False when a group's expense is edited by someone not in the group. */
  editorIsMember: boolean;
  /** Everyone who may pay or be in the split. */
  allowed: Set<string>;
  /** Those of them who have not accepted their invitation yet. */
  waiting: Set<string>;
}

/** Who can be put on an expense: the group's members and the people
 *  invited to it, or the editor's friends and pending friends. People
 *  already on the expense stay allowed. */
export async function expenseScope(editorId: string, groupId: string | null, existing?: ExpenseParties): Promise<ExpenseScope> {
  const already = existing ? [existing.paidById, ...existing.splits.map((s) => s.userId)] : [];
  if (groupId) {
    const rows = await prisma.groupMember.findMany({
      where: { groupId, status: { in: ["MEMBER", "INVITED"] } },
      select: { userId: true, status: true },
    });
    return {
      editorIsMember: rows.some((m) => m.userId === editorId && m.status === "MEMBER"),
      allowed: new Set([...rows.map((m) => m.userId), ...already]),
      waiting: new Set(rows.filter((m) => m.status === "INVITED").map((m) => m.userId)),
    };
  }
  const rows = await prisma.friendship.findMany({
    where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: editorId }, { userBId: editorId }] },
    select: { userAId: true, userBId: true, status: true },
  });
  const other = (f: (typeof rows)[number]) => (f.userAId === editorId ? f.userBId : f.userAId);
  return {
    editorIsMember: true,
    allowed: new Set([editorId, ...rows.map(other), ...already]),
    waiting: new Set(rows.filter((f) => f.status === "PENDING").map(other)),
  };
}

export type PeopleProblem = "payer_waiting" | "blocked" | "out_of_scope";

/** Why these people cannot be on this expense, or null when they can. An
 *  edit answers only for what it changes, so a block or an unanswered
 *  invitation never freezes an expense that already exists. */
export async function peopleProblem(
  editorId: string,
  scope: ExpenseScope,
  next: { paidById: string; participantIds: string[] },
  before?: ExpenseParties,
): Promise<PeopleProblem | null> {
  const { paidById, participantIds } = next;
  // #226: someone who has not accepted may share an expense, and then pay
  // for it, but not pay for one they are not in: that would owe money to a
  // person who never agreed to anything.
  const wasOutside = before?.paidById === paidById && !before.splits.some((s) => s.userId === paidById);
  if (scope.waiting.has(paidById) && !participantIds.includes(paidById) && !wasOutside) return "payer_waiting";
  // #331: no new charge directly across a block.
  const old = new Set(before ? [before.paidById, ...before.splits.map((s) => s.userId)] : []);
  const newcomers = [paidById, ...participantIds].filter((id) => !old.has(id));
  const charged = before?.paidById === paidById ? newcomers : participantIds;
  if ((await isBlockedWithAny(editorId, newcomers)) || (await isBlockedWithAny(paidById, charged))) return "blocked";
  return [paidById, ...participantIds].every((id) => scope.allowed.has(id)) ? null : "out_of_scope";
}

// ------------------------------------------------------------------- names

interface Named {
  id: string;
  name: string;
  email: string;
}

/** N6: until someone accepts a group invitation, the group knows them by
 *  the address that was invited, never by their account's name. Friends of
 *  the viewer, pending ones included, already show theirs. */
export async function inviteeNames(
  viewerId: string,
  members: { userId: string; status: string }[],
): Promise<<U extends Named>(user: U) => U> {
  const unaccepted = new Set(members.filter((m) => m.status !== "MEMBER" && m.userId !== viewerId).map((m) => m.userId));
  if (unaccepted.size > 0) {
    const known = await prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: viewerId }, { userBId: viewerId }] },
      select: { userAId: true, userBId: true },
    });
    for (const f of known) unaccepted.delete(f.userAId === viewerId ? f.userBId : f.userAId);
  }
  return (user) => (unaccepted.has(user.id) ? { ...user, name: user.email } : user);
}

/** The same for expense rows from several groups, where one person can be
 *  in one group and only invited to another. */
export async function withInviteeNames<
  E extends { paidBy: Named; splits: { amountOwedInCents: number; user?: Named }[]; group: { members: { userId: string; status: string }[] } | null },
>(viewerId: string, rows: E[]): Promise<E[]> {
  const waiting = (e: E) => (e.group?.members ?? []).filter((m) => m.status !== "MEMBER");
  const all = rows.flatMap(waiting);
  if (all.length === 0) return rows;
  const label = await inviteeNames(viewerId, all);
  return rows.map((e) => {
    const here = new Set(waiting(e).map((m) => m.userId));
    if (here.size === 0) return e;
    const named = <U extends Named>(u: U): U => (here.has(u.id) ? label(u) : u);
    return { ...e, paidBy: named(e.paidBy), splits: e.splits.map((s) => (s.user ? { ...s, user: named(s.user) } : s)) };
  });
}

/** The group fields lists of expenses need, with the memberships
 *  withInviteeNames reads. */
export const groupWithWaiting = {
  select: {
    id: true,
    name: true,
    baseCurrency: true,
    members: { where: { status: { not: "MEMBER" } }, select: { userId: true, status: true } },
  },
} as const satisfies { select: Prisma.GroupSelect };
