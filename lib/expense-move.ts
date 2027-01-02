import { mayEditExpense, expenseScope, peopleProblem } from "./expense-access";
import { convertCurrency } from "./currency";
import { expensePeople, notify } from "./notifications";
import { getMyExpense } from "./data";
import { prisma } from "./db";

// Moving an expense that is outside any group: into one of the mover's
// groups, or from one friend to another. Anyone who may edit the expense
// may move it. The website and the mobile API both go through here.
//
// The expense itself moves; nothing is copied. Its amount, shares, items,
// tax, tip, photos and history stay as they are, so what people owe each
// other in total stays the same too. Only the place it counts changes.

type Movable = NonNullable<Awaited<ReturnType<typeof getMyExpense>>>;

export type MoveProblem =
  | "not_found"
  | "deleted"
  | "in_group"
  | "stale"
  | "not_member"
  | "people_missing"
  | "people_waiting"
  | "bad_swap"
  | "blocked"
  | "payer_waiting";

export class MoveError extends Error {
  constructor(public problem: MoveProblem, message: string) {
    super(message);
  }
}

const names = (list: string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

interface GroupForMove {
  id: string;
  name: string;
  baseCurrency: string;
  members: { userId: string; status: string }[];
}

/** People who keep the expense out of a group. Someone who is not in it
 *  would hold a share nobody there could explain. Someone who was invited
 *  but has an account can see the expense today, and would lose sight of
 *  it, and of what they owe, until they accept. A person without an
 *  account sees nothing yet either way, so an invitation is enough. */
function blockers(expense: Movable, group: GroupForMove) {
  const status = new Map(group.members.map((m) => [m.userId, m.status]));
  const people = new Map([expense.paidBy, ...expense.splits.map((s) => s.user)].map((u) => [u.id, u]));
  const missing: string[] = [];
  const waiting: string[] = [];
  for (const u of people.values()) {
    const s = status.get(u.id);
    if (s === "MEMBER") continue;
    if (s !== "INVITED") missing.push(u.name);
    else if (!u.isPlaceholder) waiting.push(u.name);
  }
  return { missing, waiting };
}

async function movable(meId: string, expenseId: string): Promise<Movable> {
  const expense = await getMyExpense(meId, expenseId);
  if (!expense || !mayEditExpense(meId, expense)) throw new MoveError("not_found", "Expense not found.");
  if (expense.voidedAt) throw new MoveError("deleted", "A deleted expense cannot be moved. Restore it first.");
  if (expense.groupId) throw new MoveError("in_group", "This expense is already in a group.");
  return expense;
}

/** Payments between these people that were recorded outside any group.
 *  They stay there, so after a move the two can cancel out instead of
 *  both reading settled. */
async function hasOutsidePayments(expense: Movable) {
  const people = expensePeople(expense);
  const count = await prisma.settlement.count({
    where: { groupId: null, status: { not: "VOIDED" }, fromUserId: { in: people }, toUserId: { in: people } },
  });
  return count > 0;
}

/** Where this expense can go, and what is in the way where it cannot. */
export async function moveOptions(me: { id: string }, expenseId: string) {
  const expense = await movable(me.id, expenseId);
  const [groups, friendships, outsidePayments] = await Promise.all([
    prisma.group.findMany({
      where: { members: { some: { userId: me.id, status: "MEMBER" } } },
      select: { id: true, name: true, baseCurrency: true, members: { select: { userId: true, status: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.friendship.findMany({
      where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
      select: {
        status: true, userAId: true,
        userA: { select: { id: true, name: true, email: true, isPlaceholder: true } },
        userB: { select: { id: true, name: true, email: true, isPlaceholder: true } },
      },
    }),
    hasOutsidePayments(expense),
  ]);
  const on = new Set(expensePeople(expense));
  const others = new Map([expense.paidBy, ...expense.splits.map((s) => s.user)].filter((u) => u.id !== me.id).map((u) => [u.id, u]));
  return {
    version: expense.version,
    currency: expense.currency,
    outsidePayments,
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      baseCurrency: g.baseCurrency,
      // What the total counts as there, when the group uses another currency.
      amountInGroupCents: g.baseCurrency === expense.currency ? null : convertCurrency(expense.amountInCents, expense.currency, g.baseCurrency),
      ...blockers(expense, g),
    })),
    people: [...others.values()].map((u) => ({ id: u.id, name: u.name, email: u.email })),
    friends: friendships
      .map((f) => ({ ...(f.userAId === me.id ? f.userB : f.userA), pending: f.status === "PENDING" }))
      .filter((u) => !on.has(u.id))
      .map((u) => ({ id: u.id, name: u.name, email: u.email, isPlaceholder: u.isPlaceholder, pending: u.pending }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const stale = () => new MoveError("stale", "Someone changed this expense first. Open it again and check the change, then move it.");

/** Move an expense into one of my groups. */
export async function moveToGroup(me: { id: string }, expenseId: string, groupId: string, baseVersion?: number | null): Promise<void> {
  const expense = await movable(me.id, expenseId);
  if (baseVersion != null && baseVersion !== expense.version) throw stale();
  await prisma.$transaction(async (tx) => {
    // Read inside the transaction and hold the rows, so nobody can leave
    // the group between this check and the move.
    await tx.$queryRaw`SELECT 1 FROM "GroupMember" WHERE "groupId" = ${groupId} FOR SHARE`;
    const group = await tx.group.findFirst({
      where: { id: groupId, members: { some: { userId: me.id, status: "MEMBER" } } },
      select: { id: true, name: true, baseCurrency: true, members: { select: { userId: true, status: true } } },
    });
    if (!group) throw new MoveError("not_member", "You can only move an expense into a group you are in.");
    const { missing, waiting } = blockers(expense, group);
    if (missing.length > 0) {
      throw new MoveError("people_missing", `${names(missing)} ${missing.length === 1 ? "isn't" : "aren't"} in ${group.name}. Invite them to the group first, or take them off the expense.`);
    }
    if (waiting.length > 0) {
      throw new MoveError("people_waiting", `${names(waiting)} ${waiting.length === 1 ? "hasn't" : "haven't"} joined ${group.name} yet. Move it once they accept, so they don't lose sight of it.`);
    }
    const moved = await tx.expense.updateMany({
      where: { id: expense.id, groupId: null, voidedAt: null, version: expense.version },
      data: { groupId, version: { increment: 1 } },
    });
    if (moved.count !== 1) throw stale();
    await tx.activity.create({
      data: {
        groupId, userId: me.id, type: "expense_moved", subjectId: expense.paidById, expenseId: expense.id,
        message: `Expense "${expense.description}" moved into the group`,
        data: {
          description: expense.description, to: "group",
          amountInCents: expense.amountInCents, currency: expense.currency, participantIds: expensePeople(expense),
        },
      },
    });
  });
  await notify({ kind: "expense_changed", to: expensePeople(expense), actorId: me.id, groupId, subjectId: expense.id });
}

/** Put a friend in another person's place on an expense outside groups.
 *  They take over exactly that person's part: the share, the items, and
 *  the payment when that person paid. Nobody else's numbers move. */
export async function moveToFriend(me: { id: string }, expenseId: string, fromId: string, toId: string, baseVersion?: number | null): Promise<void> {
  const expense = await movable(me.id, expenseId);
  if (baseVersion != null && baseVersion !== expense.version) throw stale();
  const on = new Set(expensePeople(expense));
  if (fromId === me.id) throw new MoveError("bad_swap", "You can't hand your own part to someone else. Edit the expense instead.");
  if (!on.has(fromId) || on.has(toId) || toId === me.id) throw new MoveError("bad_swap", "Pick someone on the expense, and a friend who isn't on it yet.");
  const swap = (id: string) => (id === fromId ? toId : id);
  const paidById = swap(expense.paidById);
  const participantIds = expense.splits.map((s) => swap(s.userId));
  const problem = await peopleProblem(me.id, await expenseScope(me.id, null, expense), { paidById, participantIds }, expense);
  if (problem === "payer_waiting") throw new MoveError("payer_waiting", "They haven't accepted your request yet, so they can't be the one who paid for other people.");
  // The same answer for a block and a stranger, so a block is not revealed.
  if (problem) throw new MoveError("blocked", "You can only move an expense to one of your friends.");
  const values = expense.splitValues as Record<string, number> | null;
  await prisma.$transaction(async (tx) => {
    const moved = await tx.expense.updateMany({
      where: { id: expense.id, groupId: null, voidedAt: null, version: expense.version },
      data: {
        paidById, version: { increment: 1 },
        ...(values ? { splitValues: Object.fromEntries(Object.entries(values).map(([id, v]) => [swap(id), v])) } : {}),
      },
    });
    if (moved.count !== 1) throw stale();
    await tx.expenseSplit.updateMany({ where: { expenseId: expense.id, userId: fromId }, data: { userId: toId } });
    for (const item of expense.items) {
      if (item.assignedToUserId !== fromId && !item.assignedToUserIds.includes(fromId)) continue;
      await tx.expenseItem.update({
        where: { id: item.id },
        data: { assignedToUserIds: item.assignedToUserIds.map(swap), assignedToUserId: item.assignedToUserId && swap(item.assignedToUserId) },
      });
    }
    for (const charge of expense.charges) {
      if (!charge.selectedUserIds.includes(fromId)) continue;
      await tx.expenseCharge.update({ where: { id: charge.id }, data: { selectedUserIds: charge.selectedUserIds.map(swap) } });
    }
    await tx.activity.create({
      data: {
        groupId: null, userId: me.id, type: "expense_moved", subjectId: paidById, expenseId: expense.id,
        message: `Expense "${expense.description}" moved to another friend`,
        data: {
          description: expense.description, to: "friend", fromUserId: fromId, toUserId: toId,
          amountInCents: expense.amountInCents, currency: expense.currency, participantIds: [...new Set([...on, toId])],
        },
      },
    });
  });
  await notify({ kind: "expense_changed", to: [...on, toId], actorId: me.id, groupId: null, subjectId: expense.id });
}
