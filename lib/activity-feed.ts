import type { Prisma } from "./generated/prisma/client";
import { prisma } from "./db";
import { publicUserSelect } from "./data";
import { renderActivity } from "./activity-render";
import { groupWithWaiting, inviteeNames, openTo, partyExpenses, withInviteeNames } from "./expense-access";
import { QUIET_TYPES } from "./expense-history";

// The activity feed, newest first. One builder for the person's own feed
// and for a group's, on the website and in the mobile API, so a group's
// activity is always exactly the part of the person's feed that belongs
// to that group: the same entries, words, amounts and details.
//
// What someone sees: expenses and payments they are part of, everything
// in the groups they are a member of, and answers to friend requests.
// An invited person is not a member yet and sees nothing of the group.

export interface FeedPerson { id: string; name: string; email: string }

interface Base {
  /** `<kind letter>-<id>`: orders entries of the same moment. */
  key: string;
  id: string;
  at: Date;
  /** Who leads the row: the payer, or whoever did it. */
  actor: FeedPerson | null;
  subject: FeedPerson | null;
  group: { id: string; name: string } | null;
  message: string;
}

export type FeedItem =
  | (Base & {
      type: "expense";
      data: {
        expenseId: string; description: string; category: string; amountCents: number; currency: string; date: string;
        hasReceipt: boolean; participants: { id: string; name: string }[]; myShareCents: number | null; mine: boolean;
      };
    })
  | (Base & {
      type: "settlement";
      data: {
        settlementId: string; amountCents: number; currency: string; status: string; recordedById: string | null;
        paidCurrency: string | null; paidAmountInCents: number | null;
      };
    })
  | (Base & { type: "friend_request_declined"; data: { declinedByMe: boolean } })
  | (Base & {
      type: "event";
      /** expense_deleted, expense_restored, expense_edited, expense_moved,
       *  expense_receipt_added, member_joined, and so on. */
      event: string;
      data: {
        /** Null when the viewer cannot open it (any more). */
        expenseId: string | null; mine: boolean; description: string | null;
        amountCents: number | null; currency: string | null; deleted: boolean | null;
      };
    });

export interface FeedCursor { at: string; key: string }

/** Lines the feed shows as something else: an expense or a payment as
 *  itself, declines on their own, and item changes only in the expense's
 *  own history. */
const NOT_EVENTS = [...QUIET_TYPES, "expense_added", "settlement", "friend_request_declined"];
const DELETIONS = ["expense_voided", "expense_restored"];

/** Cursor filter for one source. Feed order is createdAt desc, then key
 *  desc, where key is `<kind>-<id>` (d=decline, e=expense, s=settlement,
 *  x=event). At the cursor's exact timestamp, a source whose kind letter
 *  sorts after the cursor's has all its rows BEFORE the cursor (exclude
 *  the whole timestamp), one sorting before has them all after (include
 *  it), and the cursor's own source compares ids. */
function after(kind: "d" | "e" | "s" | "x", cursor: FeedCursor | null | undefined) {
  if (!cursor) return {};
  const at = new Date(cursor.at);
  const cursorKind = cursor.key[0];
  if (kind > cursorKind) return { createdAt: { lt: at } };
  if (kind < cursorKind) return { createdAt: { lte: at } };
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.key.slice(2) } }] };
}

const memberOf = (userId: string) => ({ group: { members: { some: { userId, status: "MEMBER" as const } } } });

export interface FeedOptions {
  /** Only this group. Empty for anyone who is not a member. */
  groupId?: string;
  take: number;
  cursor?: FeedCursor | null;
  /** False for app versions from before groups had a feed: only expenses
   *  and payments the person is part of, and deletions. */
  everything?: boolean;
}

export async function getActivityFeed(
  me: { id: string; name: string; email: string },
  { groupId, take, cursor = null, everything = true }: FeedOptions,
): Promise<{ items: FeedItem[]; hasOlder: boolean }> {
  const page = { orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], take: take + 1 };
  const where = groupId ? { groupId, ...memberOf(me.id) } : null;
  const mineOrMyGroups = <W extends object>(mine: W) => where ?? (everything ? { OR: [mine, memberOf(me.id)] } : mine);
  const involvesMe: Prisma.ActivityWhereInput = {
    OR: [
      { userId: me.id },
      // Only about expenses: an invitation is not announced here.
      { type: { startsWith: "expense_" }, OR: [{ subjectId: me.id }, { data: { path: ["participantIds"], array_contains: me.id } }] },
      memberOf(me.id),
    ],
  };

  // Cursor filters ride in AND: the same-kind one is itself an OR, and
  // spreading it beside the scope would replace the scope.
  const [expenseRows, settlements, declines, events] = await Promise.all([
    prisma.expense.findMany({
      // #352: a deleted expense leaves the feed; the deletion is an event.
      where: { voidedAt: null, AND: [mineOrMyGroups(partyExpenses(me.id)), after("e", cursor)] },
      include: {
        splits: { include: { user: { select: publicUserSelect } } },
        paidBy: { select: publicUserSelect },
        group: groupWithWaiting,
      },
      ...page,
    }),
    prisma.settlement.findMany({
      where: { AND: [mineOrMyGroups({ OR: [{ fromUserId: me.id }, { toUserId: me.id }] }), after("s", cursor)] },
      include: { fromUser: { select: publicUserSelect }, toUser: { select: publicUserSelect }, group: { select: { id: true, name: true } } },
      ...page,
    }),
    groupId
      ? []
      : prisma.activity.findMany({
          where: { type: "friend_request_declined", OR: [{ subjectId: me.id }, { userId: me.id }], AND: [after("d", cursor)] },
          ...page,
        }),
    prisma.activity.findMany({
      where: {
        type: everything ? { notIn: NOT_EVENTS } : { in: DELETIONS },
        AND: [where ?? involvesMe, openTo(me.id), after("x", cursor)],
      },
      include: { group: groupWithWaiting },
      ...page,
    }),
  ]);

  const expenses = await withInviteeNames(me.id, expenseRows);
  const ids = (r: { userId: string | null; subjectId: string | null; data: unknown }) => {
    const d = (r.data ?? {}) as { fromUserId?: unknown; toUserId?: unknown };
    return [r.userId, r.subjectId, d.fromUserId, d.toUserId].filter((id): id is string => typeof id === "string");
  };
  const people = new Map(
    (await prisma.user.findMany({ where: { id: { in: [...new Set([...declines, ...events].flatMap(ids))] } }, select: publicUserSelect })).map((u) => [u.id, u]),
  );
  const nameForInvited = await inviteeNames(me.id, events.flatMap((r) => r.group?.members ?? []));
  /** Someone as the viewer knows them: by address until they join. */
  const known = (id: string | null, group?: { members: { userId: string }[] } | null): FeedPerson | null => {
    const u = id ? people.get(id) : undefined;
    if (!u) return null;
    return pick(group?.members.some((m) => m.userId === u.id) ? nameForInvited(u) : u);
  };
  const ref = (g: { id: string; name: string } | null) => (g ? { id: g.id, name: g.name } : null);
  const you = (u: { id: string; name: string }, word = "You") => (u.id === me.id ? word : u.name);

  const items: FeedItem[] = [
    ...expenses.map((e): FeedItem => ({
      key: `e-${e.id}`, id: e.id, type: "expense", at: e.createdAt,
      actor: pick(e.paidBy), subject: null, group: ref(e.group),
      message: `${you(e.paidBy)} paid for “${e.description}”`,
      data: {
        expenseId: e.id, description: e.description, category: e.category,
        amountCents: e.amountInCents, currency: e.currency, date: e.date.toISOString().slice(0, 10),
        hasReceipt: e.receiptId !== null,
        participants: e.splits.map((s) => ({ id: s.user.id, name: s.user.name })),
        // Null when I am not in the split.
        myShareCents: e.splits.find((s) => s.userId === me.id)?.amountOwedInCents ?? null,
        mine: e.paidById === me.id || e.createdById === me.id || e.splits.some((s) => s.userId === me.id),
      },
    })),
    ...settlements.map((s): FeedItem => ({
      key: `s-${s.id}`, id: s.id, type: "settlement", at: s.createdAt,
      actor: pick(s.fromUser), subject: pick(s.toUser), group: ref(s.group),
      message: `${you(s.fromUser)} paid ${you(s.toUser, "you")}`,
      data: {
        settlementId: s.id, amountCents: s.amountInCents, currency: s.currency, status: s.status, recordedById: s.recordedById,
        paidCurrency: s.paidCurrency, paidAmountInCents: s.paidAmountInCents,
      },
    })),
    ...events.map((r): FeedItem => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      const expenseId = r.expenseId ?? (typeof d.expenseId === "string" ? d.expenseId : null);
      return {
        key: `x-${r.id}`, id: r.id, type: "event", at: r.createdAt,
        event: r.type === "expense_voided" ? "expense_deleted" : r.type,
        actor: known(r.userId, r.group), subject: null, group: ref(r.group),
        message: renderActivity(r, (id) => (id === me.id ? "You" : known(id, r.group)?.name ?? "Someone"), me.id),
        data: {
          expenseId, mine: false,
          description: typeof d.description === "string" ? d.description : null,
          amountCents: typeof d.amountInCents === "number" ? d.amountInCents : null,
          currency: typeof d.currency === "string" ? d.currency : null,
          deleted: DELETIONS.includes(r.type) ? r.type === "expense_voided" : null,
        },
      };
    }),
    ...declines.map((r): FeedItem => {
      const iAsked = r.subjectId === me.id;
      const other = known(iAsked ? r.userId : r.subjectId);
      const self = pick(me);
      return {
        key: `d-${r.id}`, id: r.id, type: "friend_request_declined", at: r.createdAt,
        actor: iAsked ? other : self, subject: iAsked ? self : other, group: null,
        message: iAsked ? `${other?.name ?? "A user"} declined your friend request` : `You declined a friend request from ${other?.name ?? "a user"}`,
        data: { declinedByMe: !iAsked },
      };
    }),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || (a.key < b.key ? 1 : -1));

  const shown = items.slice(0, take);
  await settleLinks(me.id, shown);
  return { items: shown, hasOlder: items.length > take };
}

const pick = (u: FeedPerson): FeedPerson => ({ id: u.id, name: u.name, email: u.email });

/** Keep an event's link only where the viewer can still open the expense:
 *  since then they may have been taken off it. */
async function settleLinks(meId: string, items: FeedItem[]) {
  const linked = items.filter((i) => i.type === "event").filter((i) => i.data.expenseId);
  if (linked.length === 0) return;
  const rows = await prisma.expense.findMany({
    where: {
      id: { in: [...new Set(linked.map((i) => i.data.expenseId!))] },
      OR: [{ paidById: meId }, { createdById: meId }, { splits: { some: { userId: meId } } }, memberOf(meId)],
      AND: [openTo(meId)],
    },
    select: { id: true, paidById: true, createdById: true, splits: { where: { userId: meId }, select: { userId: true } } },
  });
  const open = new Map(rows.map((e) => [e.id, e.paidById === meId || e.createdById === meId || e.splits.length > 0]));
  for (const { data } of linked) {
    data.mine = open.get(data.expenseId!) ?? false;
    if (!open.has(data.expenseId!)) data.expenseId = null;
  }
}
