import { z } from "zod";
import { prisma } from "./db";
import type { User } from "./auth";
import { apiError, apiJson, paidShape, person } from "./api-v1";
import { myNet, netBetween, pairwiseNets } from "./balances";
import { withRunningBalance } from "./balance-viz";
import { expenseToCurrency, settlementToCurrency } from "./convert";
import { convertCurrency } from "./currency";
import { computeBalances, computeSimplifiedDebts } from "./debt";
import {
  findFriendship,
  getBlockedUsers,
  getFriendRequests,
  getFriends,
  getGroupInvitations,
  getMyExpenses,
  getMyGroup,
  getMyGroups,
  getMySettlements,
  resolveUserByEmail,
} from "./data";
import { decideAddFriend, isValidEmail, normalizeEmail, normalizePair } from "./friends";
import { friendInviteEmailHtml, friendRequestEmailHtml, getAppUrl, groupInviteEmailHtml, sendEmail } from "./mail";
import { issueVerificationToken } from "./email-tokens";
import { checkActionThrottle, clientIp, recordAction } from "./ratelimit";
import { MAX_GROUP_INVITEES, MAX_GROUP_NAME_LEN, parseCurrency } from "./validate";
import { notify } from "./notifications";
import { isBlockedWithAny } from "./blocks";
import { openTo, pairExpenses } from "./expense-access";
import { summarizeGroupInviteOutcomes, type GroupInviteOutcome } from "./group-page";

// Mobile API v1 friends + groups service layer.
//
// Why this replicates the web server actions instead of extracting them:
// the actions interleave redirect/flash/revalidate/header handling with
// every mutation, so extracting their cores would touch every web flow in
// the same change that adds the API. The decision logic that matters is
// already shared and unit-tested in lib/ (decideAddFriend, balances,
// debt simplification, validation, throttles, scoped data access); this
// layer reuses all of it and mirrors the actions' guard order and
// non-revealing responses step for step. Web behavior is untouched.
//
// Money is integer cents everywhere. Friend figures are converted to the
// viewer's default currency exactly like the web dashboard and friend
// page. Group balances and the settle plan mirror the web group page,
// which nets the group's stored amounts in its base currency.

export const addFriendBodySchema = z.object({ email: z.string().min(1).max(320) });

export const createGroupBodySchema = z.object({
  name: z.string().trim().min(1).max(MAX_GROUP_NAME_LEN),
  type: z.string().max(20).optional(),
  baseCurrency: z.string().trim().min(3).max(3).optional(),
  inviteEmails: z.array(z.string().max(320)).max(100).optional(),
});

export const addMembersBodySchema = z
  .object({
    email: z.string().max(320).optional(),
    emails: z.array(z.string().max(320)).max(100).optional(),
    userIds: z.array(z.string().min(1).max(64)).max(100).optional(),
  })
  .refine((b) => b.email !== undefined || (b.emails?.length ?? 0) > 0 || (b.userIds?.length ?? 0) > 0, {
    message: "Provide email, emails, or userIds.",
  });

const GROUP_TYPES = ["apartment", "house", "trip", "couple", "other"];

// --- Cursor pagination -------------------------------------------------------
// Opaque offset cursor over a newest-first list whose running balances /
// ordering were computed over the full history first (same approach as
// the web friend page, which renders a capped slice of the full ledger).

export function parsePageParams(url: URL): { limit: number; offset: number } | null {
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return null;
  const cursor = url.searchParams.get("cursor");
  if (cursor === null) return { limit, offset: 0 };
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const match = /^o:(\d+)$/.exec(decoded);
    if (!match) return null;
    return { limit, offset: Number(match[1]) };
  } catch {
    return null;
  }
}

export function pageOf<T>(rows: T[], page: { limit: number; offset: number }) {
  const items = rows.slice(page.offset, page.offset + page.limit);
  const nextOffset = page.offset + page.limit;
  return {
    items,
    nextCursor: nextOffset < rows.length ? Buffer.from(`o:${nextOffset}`, "utf8").toString("base64url") : null,
    total: rows.length,
  };
}

// --- Shared invite helpers (mirror app/actions.ts) ---------------------------

/** Setup-link email for invitees without a password yet. Best-effort:
 *  a mail failure never changes what the inviter sees. */
async function sendSetupInvite(
  target: { id: string; email: string; passwordHash: string | null },
  build: (link: string) => { subject: string; html: string },
): Promise<void> {
  if (target.passwordHash) return;
  try {
    const raw = await issueVerificationToken(target.id);
    const link = `${getAppUrl()}/verify-email?token=${encodeURIComponent(raw)}`;
    const { subject, html } = build(link);
    await sendEmail({ to: target.email, subject, html });
  } catch (err) {
    console.error("setup invite email failed:", err);
  }
}

/** Group co-membership implies an ACCEPTED friendship; never across a block. */
async function befriend(userId: string, otherId: string): Promise<boolean> {
  const [a, b] = normalizePair(userId, otherId);
  const existing = await prisma.friendship.findUnique({ where: { userAId_userBId: { userAId: a, userBId: b } } });
  if (existing?.status === "BLOCKED") return false;
  await prisma.friendship.upsert({
    where: { userAId_userBId: { userAId: a, userBId: b } },
    create: { userAId: a, userBId: b, status: "ACCEPTED" },
    update: { status: "ACCEPTED" },
  });
  return true;
}

const notFound = () => apiError(404, "not_found", "Not found.");
const throttled = () => apiError(429, "throttled", "Too many requests. Try again later.");

// --- Friends -----------------------------------------------------------------

export async function listFriends(me: User): Promise<Response> {
  const [friends, requests, blocked, expensesRaw, settlementsRaw] = await Promise.all([
    getFriends(me.id),
    getFriendRequests(me.id),
    getBlockedUsers(me.id),
    getMyExpenses(me.id),
    getMySettlements(me.id),
  ]);
  const currency = me.defaultCurrency;
  const nets = pairwiseNets(
    me.id,
    expensesRaw.map((e) => expenseToCurrency(e, currency)),
    settlementsRaw.map((s) => settlementToCurrency(s, currency)),
  );
  return apiJson({
    currency,
    friends: friends.map((f) => ({ ...person(f), netCents: nets.get(f.id) ?? 0 })),
    pendingIncoming: requests.incoming.map(person),
    pendingOutgoing: requests.outgoing.map(person),
    blocked: blocked.map(person),
  });
}

export async function friendDetail(me: User, friendId: string, url: URL): Promise<Response> {
  const page = parsePageParams(url);
  if (!page) return apiError(400, "invalid_request", "limit must be 1-100 and cursor must be a cursor from a previous response.");
  const friendship = await findFriendship(me.id, friendId).catch(() => null);
  // Mirror the web friend page gate: ACCEPTED opens it; PENDING only once
  // the pair already shares an expense; BLOCKED or no row is a 404, so
  // the id cannot be used as a lookup.
  if (!friendship || friendship.status === "BLOCKED") return notFound();
  if (friendship.status === "PENDING") {
    const shared = await prisma.expense.findFirst({
      where: pairExpenses(me.id, friendId),
      select: { id: true },
    });
    if (!shared) return notFound();
  }
  const friend = await prisma.user.findUnique({ where: { id: friendId } });
  if (!friend) return notFound();

  const [expenses, settlements] = await Promise.all([
    prisma.expense.findMany({
      where: {
        OR: [
          { paidById: me.id, splits: { some: { userId: friendId } } },
          { paidById: friendId, splits: { some: { userId: me.id } } },
          { splits: { some: { userId: me.id } }, AND: { splits: { some: { userId: friendId } } } },
        ],
        AND: [openTo(me.id)],
      },
      include: { splits: true, paidBy: true, group: true },
      orderBy: { date: "desc" },
    }),
    prisma.settlement.findMany({
      where: { OR: [{ fromUserId: me.id, toUserId: friendId }, { fromUserId: friendId, toUserId: me.id }] },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const currency = me.defaultCurrency;
  const netCents = netBetween(
    me.id,
    friendId,
    expenses.map((e) => expenseToCurrency(e, currency)),
    settlements.map((x) => settlementToCurrency(x, currency)),
  );
  // Signed effect of each event on my net, mirroring the web ledger:
  // voided expenses and unconfirmed settlements move nothing, and a
  // third-party-paid group expense does not move our pairwise balance.
  const expenseDelta = (e: (typeof expenses)[number]) => {
    if (e.voidedAt) return 0;
    if (e.paidById === me.id) {
      const theirShare = e.splits.find((x) => x.userId === friendId)?.amountOwedInCents ?? 0;
      return convertCurrency(theirShare, e.currency, currency);
    }
    if (e.paidById === friendId) {
      const myShare = e.splits.find((x) => x.userId === me.id)?.amountOwedInCents ?? 0;
      return -convertCurrency(myShare, e.currency, currency);
    }
    return 0;
  };
  const settlementDelta = (x: (typeof settlements)[number]) => {
    if (x.status !== "CONFIRMED" && x.status !== "VOID_REQUESTED") return 0;
    const amt = convertCurrency(x.amountInCents, x.currency, currency);
    return x.fromUserId === me.id ? amt : -amt;
  };
  const ledger = withRunningBalance([
    ...expenses.filter((e) => !e.voidedAt).map((e) => ({
      kind: "expense" as const,
      at: e.date,
      deltaCents: expenseDelta(e),
      entry: {
        kind: "expense" as const,
        id: e.id,
        description: e.description,
        category: e.category,
        date: e.date.toISOString(),
        amountCents: e.amountInCents,
        currency: e.currency,
        paidById: e.paidById,
        groupId: e.groupId,
        groupName: e.group?.name ?? null,
        voided: e.voidedAt !== null,
        deleted: e.voidedAt !== null,
      },
    })),
    ...settlements.map((x) => ({
      kind: "settlement" as const,
      at: x.createdAt,
      deltaCents: settlementDelta(x),
      entry: {
        kind: "settlement" as const,
        id: x.id,
        date: x.createdAt.toISOString(),
        amountCents: x.amountInCents,
        currency: x.currency,
        ...paidShape(x),
        fromUserId: x.fromUserId,
        toUserId: x.toUserId,
        groupId: x.groupId,
        status: x.status,
        // Who recorded it and who asked to void decide which lifecycle
        // actions the app may offer (confirm/reject vs cancel, agree vs
        // withdraw) without a second round trip per row.
        recordedById: x.recordedById,
        voidRequestedById: x.voidRequestedById,
      },
    })),
  ]);
  const rows = ledger.map((row) => ({ ...row.entry, deltaCents: row.deltaCents, balanceAfterCents: row.balanceAfterCents }));
  const paged = pageOf(rows, page);
  return apiJson({
    friend: person(friend),
    friendshipStatus: friendship.status,
    currency,
    netCents,
    timeline: paged.items,
    nextCursor: paged.nextCursor,
    total: paged.total,
  });
}

export async function addFriend(me: User, rawEmail: string, headersList: { get(name: string): string | null }): Promise<Response> {
  if (await checkActionThrottle("friend_add", me.email)) return throttled();
  const email = normalizeEmail(rawEmail);
  const existing = await prisma.user.findUnique({ where: { email } }).catch(() => null);
  const friendship = existing && existing.id !== me.id ? await findFriendship(me.id, existing.id) : null;
  const decision = decideAddFriend({
    myId: me.id,
    myEmail: me.email,
    email,
    existingUser: existing ? { id: existing.id, email: existing.email, isPlaceholder: existing.isPlaceholder } : null,
    friendship: friendship ? { status: friendship.status, requestedById: friendship.requestedById } : null,
  });
  if (decision.kind === "invalid-email") return apiError(400, "invalid_email", "Enter a valid email address.");
  if (decision.kind === "self") return apiError(400, "own_email", "That is your own email address.");
  if (decision.kind === "already-friends") {
    return apiJson({ status: "already_friends", friendId: decision.userId });
  }
  if (decision.kind === "accept-theirs") {
    await prisma.friendship.update({ where: { id: friendship!.id }, data: { status: "ACCEPTED" } });
    await notify({ kind: "friend_accepted", to: [decision.userId], actorId: me.id });
    await recordAction("friend_add", me.email, clientIp(headersList));
    return apiJson({ status: "accepted", friendId: decision.userId });
  }
  // Non-revealing from here, exactly like web: the response is identical
  // whether the target is registered, a new placeholder, already
  // requested, or a pair with a block (which silently no-ops).
  const sent = () => apiJson({ status: "request_sent" });
  if (decision.kind === "blocked" || decision.kind === "already-requested") return sent();
  const target = decision.kind === "request-existing" ? existing! : (await resolveUserByEmail(email)).user;
  const [a, b] = normalizePair(me.id, target.id);
  await prisma.friendship.upsert({
    where: { userAId_userBId: { userAId: a, userBId: b } },
    create: { userAId: a, userBId: b, status: "PENDING", requestedById: me.id },
    update: {},
  });
  await recordAction("friend_add", me.email, clientIp(headersList));
  await notify({ kind: "friend_request", to: [target.id], actorId: me.id });
  if (target.passwordHash) {
    try {
      await sendEmail({
        to: target.email,
        subject: `${me.name} sent you a friend request on SplitMojo`,
        html: friendRequestEmailHtml(me.name, `${getAppUrl()}/friends`),
      });
    } catch (err) {
      console.error("friend request email failed:", err);
    }
  } else {
    await sendSetupInvite(target, (link) => ({
      subject: `${me.name} invited you to SplitMojo`,
      html: friendInviteEmailHtml(me.name, link),
    }));
  }
  return sent();
}

export type FriendAction = "accept" | "decline" | "cancel" | "remove" | "block";

/** Friend mutations mirror the web guards; a guard that does not apply
 *  is a no-op reported as applied:false (web silently redirects).
 *  Remove/block/decline never void or change expenses. */
export async function friendAction(me: User, friendId: string, action: FriendAction): Promise<Response> {
  const friendship = await findFriendship(me.id, friendId);
  let applied = false;
  if (action === "accept") {
    if (friendship?.status === "PENDING" && friendship.requestedById === friendId) {
      await prisma.friendship.update({ where: { id: friendship.id }, data: { status: "ACCEPTED" } });
      await notify({ kind: "friend_accepted", to: [friendId], actorId: me.id });
      applied = true;
    }
  } else if (action === "decline") {
    if (friendship?.status === "PENDING" && friendship.requestedById === friendId) {
      await prisma.friendship.delete({ where: { id: friendship.id } });
      // Declining does not void expenses split while pending; the
      // requester only gets an activity note (maintainer decision).
      await prisma.activity.create({
        data: { groupId: null, userId: me.id, type: "friend_request_declined", subjectId: friendId, message: "A friend request was declined", data: {} },
      });
      applied = true;
    }
  } else if (action === "cancel") {
    if (friendship?.status === "PENDING" && friendship.requestedById === me.id) {
      await prisma.friendship.delete({ where: { id: friendship.id } });
      applied = true;
    }
  } else if (action === "remove") {
    // A BLOCKED row belongs to whoever created the block; the blocked
    // party cannot delete it and silently unblock themselves.
    const foreignBlock = friendship?.status === "BLOCKED" && friendship.blockedById !== me.id;
    if (friendship && !foreignBlock) {
      await prisma.friendship.delete({ where: { id: friendship.id } });
      applied = true;
    }
  } else if (action === "block") {
    if (friendId && friendId !== me.id) {
      const target = await prisma.user.findUnique({ where: { id: friendId }, select: { id: true } });
      if (target) {
        const foreignBlock = friendship?.status === "BLOCKED" && friendship.blockedById !== me.id;
        if (!foreignBlock) {
          const [a, b] = normalizePair(me.id, friendId);
          await prisma.friendship.upsert({
            where: { userAId_userBId: { userAId: a, userBId: b } },
            create: { userAId: a, userBId: b, status: "BLOCKED", blockedById: me.id },
            update: { status: "BLOCKED", blockedById: me.id },
          });
          applied = true;
        }
      }
    }
  }
  return apiJson({ status: action, applied });
}

// --- Groups ------------------------------------------------------------------

function groupSummary(me: User, group: Awaited<ReturnType<typeof getMyGroups>>[number]) {
  return {
    id: group.id,
    name: group.name,
    type: group.type,
    baseCurrency: group.baseCurrency,
    memberCount: group.members.filter((m) => m.status === "MEMBER").length,
    netCents: myNet(
      me.id,
      group.expenses.map((e) => expenseToCurrency(e, group.baseCurrency)),
      group.settlements,
    ),
  };
}

export async function listGroups(me: User): Promise<Response> {
  const [groups, invitations] = await Promise.all([getMyGroups(me.id), getGroupInvitations(me.id)]);
  return apiJson({
    groups: groups.map((g) => groupSummary(me, g)),
    invitations: invitations.map(({ group, invitedById, invitedByName }) => ({
      groupId: group.id,
      groupName: group.name,
      baseCurrency: group.baseCurrency,
      invitedById,
      invitedByName,
    })),
  });
}

export async function groupDetail(me: User, groupId: string, url: URL): Promise<Response> {
  const page = parsePageParams(url);
  if (!page) return apiError(400, "invalid_request", "limit must be 1-100 and cursor must be a cursor from a previous response.");
  const group = await getMyGroup(me.id, groupId).catch(() => null);
  if (!group) return notFound();
  const myMembership = group.members.find((m) => m.userId === me.id);
  // An invited user sees only the invitation — no members, balances, or
  // expenses until they accept (web group page rule).
  if (myMembership?.status === "INVITED") {
    const inviter = myMembership.invitedById
      ? group.members.find((m) => m.userId === myMembership.invitedById)?.user
      : null;
    return apiJson({
      group: { id: group.id, name: group.name, type: group.type, baseCurrency: group.baseCurrency },
      membershipStatus: "INVITED",
      invitedBy: inviter ? { id: inviter.id, name: inviter.name } : null,
    });
  }

  // Balances + settle plan exactly as the web group page computes them.
  const balances = computeBalances(group.expenses);
  for (const s of group.settlements) {
    if (s.status !== "CONFIRMED" && s.status !== "VOID_REQUESTED") continue;
    balances.set(s.fromUserId, (balances.get(s.fromUserId) ?? 0) + s.amountInCents);
    balances.set(s.toUserId, (balances.get(s.toUserId) ?? 0) - s.amountInCents);
  }
  const settlePlan = computeSimplifiedDebts(balances);
  const memberRows = group.members.filter((m) => m.status === "MEMBER" || m.status === "INVITED");
  const nameOf = (uid: string) => group.members.find((m) => m.userId === uid)?.user.name ?? "Former member";

  const expenses = group.expenses.filter((e) => !e.voidedAt).sort(
    (a, b) => b.date.getTime() - a.date.getTime() || b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const paged = pageOf(
    expenses.map((e) => ({
      id: e.id,
      description: e.description,
      category: e.category,
      notes: e.notes,
      date: e.date.toISOString(),
      amountCents: e.amountInCents,
      currency: e.currency,
      paidById: e.paidById,
      paidByName: e.paidBy.name,
      voided: e.voidedAt !== null,
      deleted: e.voidedAt !== null,
      splits: e.splits.map((s) => ({ userId: s.userId, amountOwedCents: s.amountOwedInCents })),
    })),
    page,
  );

  return apiJson({
    group: {
      id: group.id,
      name: group.name,
      type: group.type,
      baseCurrency: group.baseCurrency,
      memberCount: group.members.filter((m) => m.status === "MEMBER").length,
      netCents: balances.get(me.id) ?? 0,
    },
    membershipStatus: "MEMBER",
    currency: group.baseCurrency,
    // Invited people can be put on expenses already, so their rows carry
    // a balance too. `name` is their email unless the viewer knows them
    // (getMyGroup), so the name behind an invited address is not
    // revealed. Suppressed invitations look like ordinary pending
    // invites here by design.
    members: memberRows.map((m) =>
      m.status === "MEMBER"
        ? { ...person(m.user), status: m.status, netCents: balances.get(m.userId) ?? 0 }
        : { ...person(m.user), status: m.status, invitedById: m.invitedById, netCents: balances.get(m.userId) ?? 0 },
    ),
    // This server takes invited people on a group's expenses; older ones
    // refuse them, and the app must not offer it there.
    invitedCanShare: true,
    formerMemberBalances: [...balances.entries()]
      .filter(([uid, v]) => v !== 0 && !memberRows.some((m) => m.userId === uid))
      .map(([userId, netCents]) => ({ userId, name: nameOf(userId), netCents })),
    settlePlan: settlePlan.map((d) => ({
      fromUserId: d.from,
      fromName: nameOf(d.from),
      toUserId: d.to,
      toName: nameOf(d.to),
      amountCents: d.amountInCents,
      // A payment with someone who has not joined yet waits until they do.
      awaitingInvitation: memberRows.some((m) => m.status === "INVITED" && (m.userId === d.from || m.userId === d.to)),
    })),
    // Recorded payments, newest first, mirroring the web group page so
    // the app can offer confirm/reject/void in group context too. A void
    // request still counts until the other party agrees.
    settlements: group.settlements.slice(0, 100).map((x) => ({
      id: x.id,
      fromUserId: x.fromUserId,
      fromName: x.fromUser.name,
      toUserId: x.toUserId,
      toName: x.toUser.name,
      amountCents: x.amountInCents,
      currency: x.currency,
      ...paidShape(x),
      status: x.status,
      countsTowardBalances: x.status === "CONFIRMED" || x.status === "VOID_REQUESTED",
      recordedById: x.recordedById,
      voidRequestedById: x.voidRequestedById,
      createdAt: x.createdAt.toISOString(),
    })),
    pendingInvitations: memberRows
      .filter((m) => m.status === "INVITED")
      .map((m) => ({ userId: m.user.id, email: m.user.email, invitedById: m.invitedById })),
    expenses: paged.items,
    nextCursor: paged.nextCursor,
    total: paged.total,
  });
}

export async function createGroup(
  me: User,
  body: z.infer<typeof createGroupBodySchema>,
  headersList: { get(name: string): string | null },
): Promise<Response> {
  if (await checkActionThrottle("group_create", me.email)) return throttled();
  const type = body.type && GROUP_TYPES.includes(body.type) ? body.type : "other";
  let baseCurrency: string;
  try {
    baseCurrency = parseCurrency(body.baseCurrency ?? "USD");
  } catch {
    return apiError(400, "invalid_currency", "currency must be a supported currency code");
  }
  const inviteEmails = [
    ...new Set((body.inviteEmails ?? []).map(normalizeEmail).filter((e) => isValidEmail(e) && e !== normalizeEmail(me.email))),
  ];
  if (inviteEmails.length > MAX_GROUP_INVITEES) {
    return apiError(400, "too_many_invitees", `at most ${MAX_GROUP_INVITEES} people can be invited at once`);
  }
  const invitees: { user: Awaited<ReturnType<typeof resolveUserByEmail>>["user"]; suppressed: boolean }[] = [];
  for (const email of inviteEmails) {
    const u = (await resolveUserByEmail(email)).user;
    // #331: suppress when a block exists either direction between the
    // invitee and anyone already going into the group.
    const goingIn = [me.id, ...invitees.filter((i) => !i.suppressed).map((i) => i.user.id)];
    invitees.push({ user: u, suppressed: await isBlockedWithAny(u.id, goingIn) });
  }
  const group = await prisma.group.create({
    data: {
      name: body.name,
      type,
      baseCurrency,
      members: {
        create: [
          { userId: me.id, status: "MEMBER" },
          ...[...new Map(invitees.map((i) => [i.user.id, i])).values()].map((i) => ({
            userId: i.user.id,
            status: "INVITED" as const,
            invitedById: me.id,
            inviteSuppressed: i.suppressed,
          })),
        ],
      },
      activities: { create: { userId: me.id, type: "group_created", message: `Group "${body.name}" created`, data: {} } },
    },
  });
  await recordAction("group_create", me.email, clientIp(headersList));
  await notify({ kind: "group_invite", to: invitees.filter((i) => !i.suppressed).map((i) => i.user.id), actorId: me.id, groupId: group.id });
  const emailed = new Set<string>();
  for (const i of invitees) {
    if (i.suppressed || emailed.has(i.user.id)) continue;
    emailed.add(i.user.id);
    await sendSetupInvite(i.user, (link) => ({
      subject: `${me.name} invited you to the group "${body.name}" on SplitMojo`,
      html: groupInviteEmailHtml(me.name, body.name, link),
    }));
  }
  return apiJson(
    {
      group: { id: group.id, name: group.name, type: group.type, baseCurrency: group.baseCurrency, memberCount: 1, netCents: 0 },
      invitedCount: new Map(invitees.map((i) => [i.user.id, i])).size,
    },
    201,
  );
}


/** One group invitation, mirroring the web invite helper step for step. */
async function inviteGroupMember(me: User, groupId: string, email: string, ip: string): Promise<GroupInviteOutcome> {
  if (!isValidEmail(email) || email === normalizeEmail(me.email)) return "invalid";
  const { user } = await resolveUserByEmail(email);
  const prior = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: user.id, groupId } } });
  if (prior?.status === "DECLINED") return "declined";
  // #323: already a member — no activity/notification/email, and the
  // caller reports it truthfully instead of counting an invitation.
  if (prior?.status === "MEMBER") return "already-member";
  const memberRows = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" }, select: { userId: true } });
  if (await isBlockedWithAny(user.id, memberRows.map((m) => m.userId))) {
    // Suppressed invitation (#331: block vs any current member, either
    // direction): looks like a pending invite to the group,
    // never surfaced to the invitee, so the block stays hidden.
    await prisma.groupMember.upsert({
      where: { userId_groupId: { userId: user.id, groupId } },
      create: { userId: user.id, groupId, status: "INVITED", invitedById: me.id, inviteSuppressed: true },
      update: {},
    });
    await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_invited", subjectId: user.id, message: "A new member was invited to the group", data: {} } });
    return "added";
  }
  await prisma.groupMember.upsert({
    where: { userId_groupId: { userId: user.id, groupId } },
    create: { userId: user.id, groupId, status: "INVITED", invitedById: me.id },
    update: {},
  });
  await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_invited", subjectId: user.id, message: "A new member was invited to the group", data: {} } });
  await recordAction("group_member_add", me.email, ip);
  await notify({ kind: "group_invite", to: [user.id], actorId: me.id, groupId });
  const groupRow = await prisma.group.findUnique({ where: { id: groupId }, select: { name: true } });
  await sendSetupInvite(user, (link) => ({
    subject: `${me.name} invited you to the group "${groupRow?.name ?? "a group"}" on SplitMojo`,
    html: groupInviteEmailHtml(me.name, groupRow?.name ?? "a group", link),
  }));
  return "added";
}

export async function addGroupMembers(
  me: User,
  groupId: string,
  body: z.infer<typeof addMembersBodySchema>,
  headersList: { get(name: string): string | null },
): Promise<Response> {
  if (await checkActionThrottle("group_member_add", me.email)) return throttled();
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  // Non-members get a 404, never confirmation the group exists.
  if (!membership || membership.status !== "MEMBER") return notFound();
  const emails = new Set<string>(
    [...(body.emails ?? []), ...(body.email ? [body.email] : [])].map(normalizeEmail).filter(Boolean),
  );
  for (const userId of body.userIds ?? []) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
    if (u) emails.add(normalizeEmail(u.email));
    else emails.add(""); // unknown id counts as an invalid invitee, like a bad address
  }
  const list = [...emails];
  if (list.length === 0) return apiError(400, "member_email_invalid", "Enter a valid email address.");
  if (list.length > MAX_GROUP_INVITEES) {
    return apiError(400, "too_many_invitees", `at most ${MAX_GROUP_INVITEES} people can be invited at once`);
  }
  const ip = clientIp(headersList);
  const outcomes: GroupInviteOutcome[] = [];
  for (const email of list) outcomes.push(await inviteGroupMember(me, groupId, email, ip));
  const summary = summarizeGroupInviteOutcomes(outcomes);
  if (summary === "already-member") return apiJson({ status: "already_member", recorded: 0 });
  if (summary === "invalid") {
    return apiError(400, "member_email_invalid", "Enter a valid email address.");
  }
  if (summary === "declined") {
    return apiError(409, "member_previously_declined", "That person previously declined this group.");
  }
  return apiJson({ status: "invitations_recorded", recorded: outcomes.filter((o) => o === "added").length });
}

export async function acceptGroupInvite(me: User, groupId: string): Promise<Response> {
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  if (!membership || membership.status !== "INVITED" || membership.inviteSuppressed) {
    return apiError(404, "no_pending_invitation", "No pending invitation for this group.");
  }
  // #331: re-check at accept time; suppress + same 404 if a block now
  // exists between the invitee and any current member.
  const memberRows = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" }, select: { userId: true } });
  if (await isBlockedWithAny(me.id, memberRows.map((m) => m.userId))) {
    await prisma.groupMember.update({
      where: { userId_groupId: { userId: me.id, groupId } },
      data: { inviteSuppressed: true },
    });
    return apiError(404, "no_pending_invitation", "No pending invitation for this group.");
  }
  await prisma.groupMember.update({
    where: { userId_groupId: { userId: me.id, groupId } },
    data: { status: "MEMBER", joinedAt: new Date() },
  });
  if (membership.invitedById && membership.invitedById !== me.id) {
    await befriend(membership.invitedById, me.id);
  }
  await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_joined", message: "A member joined the group", data: {} } });
  await notify({ kind: "group_joined", to: [membership.invitedById], actorId: me.id, groupId });
  return apiJson({ status: "joined", groupId });
}

export async function declineGroupInvite(me: User, groupId: string): Promise<Response> {
  const { count } = await prisma.groupMember.updateMany({
    where: { userId: me.id, groupId, status: "INVITED", inviteSuppressed: false },
    data: { status: "DECLINED" },
  });
  return apiJson({ status: "declined", applied: count === 1 });
}

export async function leaveGroup(me: User, groupId: string): Promise<Response> {
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  // Turning down an invitation is remembered, like the decline button
  // does; a suppressed one is never shown to the person it is for.
  if (membership?.status === "INVITED" && !membership.inviteSuppressed) return declineGroupInvite(me, groupId);
  if (membership?.status !== "MEMBER") return notFound();
  // Web policy today: leaving is allowed at any balance; past expenses
  // stay as history and balances with remaining members are preserved.
  // The balance at leave time is reported so the app can confirm with
  // the user before calling this.
  let balanceCents: number | null = null;
  const group = await getMyGroup(me.id, groupId).catch(() => null);
  if (group) {
    const balances = computeBalances(group.expenses);
    for (const s of group.settlements) {
      if (s.status !== "CONFIRMED" && s.status !== "VOID_REQUESTED") continue;
      balances.set(s.fromUserId, (balances.get(s.fromUserId) ?? 0) + s.amountInCents);
      balances.set(s.toUserId, (balances.get(s.toUserId) ?? 0) - s.amountInCents);
    }
    balanceCents = balances.get(me.id) ?? 0;
  }
  await prisma.groupMember.delete({ where: { userId_groupId: { userId: me.id, groupId } } });
  await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_left", message: "A member left the group", data: {} } });
  return apiJson({ status: "left", applied: true, balanceCents });
}
