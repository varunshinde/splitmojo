import { prisma } from "./db";
import type { NotificationOutbox } from "./generated/prisma/client";
import { pairwiseNets } from "./balances";
import { expenseToCurrency, settlementToCurrency } from "./convert";
import { findFriendship, getMyExpenses, getMySettlements } from "./data";
import { getAppUrl, passwordChangedEmailHtml, sendEmail } from "./mail";
import {
  BATCH_DELAY_MS,
  DAILY_CAP,
  expenseBatchText,
  isQuiet,
  KIND_CATEGORY,
  monthlyKey,
  nextAllowed,
  REMINDER_DELAY_MS,
  STALE_AFTER_MS,
  tidy,
  type ExpenseChange,
  type NotificationKind,
} from "./notification-rules";
import { isExpoToken, pushSendingEnabled, readReceipts, sendPushes, type PushMessage } from "./push";
import { reportAuthFailure } from "./report-error";

// Push notifications: queue on every event, send when allowed.
//
// - Callers (web actions and the mobile API alike) say what happened with
//   notify(); it runs after the response and can never fail the request.
// - The outbox holds ids only. Text is built from the current rows at send
//   time, which is also when preferences, mutes, blocks and quiet hours
//   are checked, so nothing outdated or unwanted goes out.
// - Nothing on a lock screen carries an amount, an email address or an
//   expense description.
// - Sending is triggered by the next event and by the daily jobs in
//   vercel.json; /api/cron/notifications may be called more often.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CLAIM_MS = 10 * MINUTE;
const RETRY_MS = 15 * MINUTE;
const MAX_ATTEMPTS = 5;
const DELIVER_LIMIT = 500;

/** Run after the response when there is one; inline in tests and jobs.
 *  Failures are reported and swallowed. */
async function runAfterResponse(flow: string, task: () => Promise<unknown>): Promise<void> {
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      reportAuthFailure(flow, error);
    }
  };
  try {
    const { after } = await import("next/server");
    after(guarded);
  } catch {
    await guarded();
  }
}

// ---------------------------------------------------------------- queueing

export interface NotifyInput {
  kind: NotificationKind;
  /** Who should hear about it. The actor is always left out. */
  to: (string | null | undefined)[];
  actorId: string | null;
  groupId?: string | null;
  /** Expense or settlement id. */
  subjectId?: string;
}

/** Tell people about something that has just been saved. */
export async function notify(...inputs: NotifyInput[]): Promise<void> {
  if (!pushSendingEnabled()) return;
  await runAfterResponse("notify", async () => {
    await queue(inputs);
    await deliverDue();
  });
}

/** Everyone an expense involves: the payer and the people in the split. */
export function expensePeople(e: { paidById: string; splits: { userId: string }[] }): string[] {
  return [e.paidById, ...e.splits.map((s) => s.userId)];
}

const isExpenseKind = (kind: string) => KIND_CATEGORY[kind as NotificationKind] === "expenses";

export async function queue(inputs: NotifyInput[], now = new Date()): Promise<void> {
  const wanted = inputs.flatMap((input) =>
    [...new Set(input.to)].filter((id): id is string => !!id && id !== input.actorId).map((userId) => ({ userId, input })),
  );
  if (wanted.length === 0) return;
  // Only people with a registered device: everyone else leaves no trace.
  const users = await prisma.user.findMany({
    where: {
      id: { in: [...new Set(wanted.map((w) => w.userId))] },
      isPlaceholder: false,
      isSuspended: false,
      pushTokens: { some: {} },
    },
    select: { id: true, notificationPreference: true },
  });
  const prefs = new Map(users.map((u) => [u.id, u.notificationPreference]));
  const day = now.toISOString().slice(0, 10);

  const rows = [];
  for (const { userId, input } of wanted) {
    if (!prefs.has(userId)) continue;
    const pref = prefs.get(userId);
    if (pref && !pref[KIND_CATEGORY[input.kind]]) continue;
    const base = {
      userId,
      kind: input.kind,
      actorId: input.actorId,
      groupId: input.groupId ?? null,
      subjectId: input.subjectId ?? null,
    };
    if (isExpenseKind(input.kind)) {
      // Join the batch that is already waiting, if there is one.
      const open = await prisma.notificationOutbox.findFirst({
        where: {
          userId,
          kind: { in: Object.keys(KIND_CATEGORY).filter(isExpenseKind) },
          groupId: base.groupId,
          ...(base.groupId ? {} : { actorId: input.actorId }),
          finishedAt: null,
          sendAfter: { gt: now },
        },
        orderBy: { sendAfter: "asc" },
        select: { sendAfter: true },
      });
      const sendAfter = open?.sendAfter ?? nextAllowed(new Date(now.getTime() + BATCH_DELAY_MS), pref?.timeZone);
      rows.push({ ...base, dedupeKey: null, sendAfter, createdAt: now });
      continue;
    }
    const about = base.subjectId ?? base.groupId ?? base.actorId;
    rows.push({ ...base, dedupeKey: `${input.kind}:${about}:${day}`, sendAfter: nextAllowed(now, pref?.timeZone), createdAt: now });
    if (input.kind === "payment_recorded") {
      rows.push({
        ...base,
        kind: "payment_reminder",
        dedupeKey: `payment_reminder:${about}`,
        sendAfter: nextAllowed(new Date(now.getTime() + REMINDER_DELAY_MS), pref?.timeZone),
        createdAt: now,
      });
    }
  }
  if (rows.length > 0) await prisma.notificationOutbox.createMany({ data: rows, skipDuplicates: true });
}

// ---------------------------------------------------------------- delivery

export interface DeliveryResult {
  sent: number;
  skipped: number;
  postponed: number;
  retried: number;
}

/** Rows that become one push: a group's expense changes, or several
 *  payments one person recorded together. Everything else stands alone. */
function bucketKey(row: NotificationOutbox): string {
  if (isExpenseKind(row.kind)) return `expenses:${row.groupId ?? `with:${row.actorId}`}`;
  if (row.kind === "payment_recorded" || row.kind === "payment_reminder") return `${row.kind}:${row.actorId}`;
  return row.id;
}

/** Send everything that is due. Safe to run from several places at once:
 *  each row is claimed by exactly one run. */
export async function deliverDue(now = new Date()): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, skipped: 0, postponed: 0, retried: 0 };
  if (!pushSendingEnabled()) return result;

  const claimable = {
    finishedAt: null,
    sendAfter: { lte: now },
    OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - CLAIM_MS) } }],
  };
  const due = await prisma.notificationOutbox.findMany({
    where: claimable,
    orderBy: { sendAfter: "asc" },
    take: DELIVER_LIMIT,
    select: { id: true },
  });
  if (due.length === 0) return result;
  // Repeating the condition here is what makes the claim exclusive.
  const claimed = await prisma.notificationOutbox.updateManyAndReturn({
    where: { ...claimable, id: { in: due.map((d) => d.id) } },
    data: { claimedAt: now, attempts: { increment: 1 } },
  });
  const finish = (rows: NotificationOutbox[], outcome: string) =>
    prisma.notificationOutbox.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { finishedAt: now, outcome } });
  // One push, one "sent" row: the daily cap counts pushes, not changes.
  const finishSent = async ([first, ...rest]: NotificationOutbox[]) => {
    await finish([first], "sent");
    if (rest.length > 0) await finish(rest, "merged");
  };

  const byUser = Map.groupBy(claimed, (r) => r.userId);
  const outgoing: { rows: NotificationOutbox[]; message: PushMessage; tokens: string[] }[] = [];
  for (const [userId, rows] of byUser) {
    const [user, mutes, sentToday] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { isSuspended: true, isPlaceholder: true, notificationPreference: true, pushTokens: { select: { token: true } } },
      }),
      prisma.notificationGroupMute.findMany({ where: { userId }, select: { groupId: true } }),
      prisma.notificationOutbox.count({ where: { userId, outcome: "sent", finishedAt: { gte: new Date(now.getTime() - DAY) } } }),
    ]);
    const tokens = (user?.pushTokens ?? []).map((t) => t.token).filter(isExpoToken);
    if (!user || user.isSuspended || user.isPlaceholder || tokens.length === 0) {
      await finish(rows, "skipped");
      result.skipped += rows.length;
      continue;
    }
    const pref = user.notificationPreference;
    if (isQuiet(now, pref?.timeZone)) {
      // Not an attempt: just wait for the morning.
      await prisma.notificationOutbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { claimedAt: null, attempts: { decrement: 1 }, sendAfter: nextAllowed(now, pref?.timeZone) },
      });
      result.postponed += rows.length;
      continue;
    }
    const muted = new Set(mutes.map((m) => m.groupId));
    let room = DAILY_CAP - sentToday;
    for (const bucket of Map.groupBy(rows, bucketKey).values()) {
      const fresh = bucket.filter((r) => now.getTime() - r.sendAfter.getTime() <= STALE_AFTER_MS);
      const stale = bucket.filter((r) => !fresh.includes(r));
      if (stale.length > 0) {
        await finish(stale, "expired");
        result.skipped += stale.length;
      }
      if (fresh.length === 0) continue;
      const allowed = (!pref || pref[KIND_CATEGORY[fresh[0].kind as NotificationKind]]) && room > 0;
      const message = allowed ? await render(userId, fresh, muted) : null;
      if (!message) {
        await finish(fresh, "skipped");
        result.skipped += fresh.length;
        continue;
      }
      room -= 1;
      outgoing.push({ rows: fresh, message, tokens });
    }
  }

  const flat = outgoing.flatMap((o) => o.tokens.map((token) => ({ token, message: o.message })));
  const results = await sendAndRecord(flat);
  let at = 0;
  for (const o of outgoing) {
    const mine = results.slice(at, (at += o.tokens.length));
    if (mine.some((r) => r === "ok")) {
      await finishSent(o.rows);
      result.sent += 1;
    } else if (mine.some((r) => r === "retry") && o.rows.every((r) => r.attempts < MAX_ATTEMPTS)) {
      await prisma.notificationOutbox.updateMany({
        where: { id: { in: o.rows.map((r) => r.id) } },
        data: { claimedAt: null, sendAfter: new Date(now.getTime() + RETRY_MS) },
      });
      result.retried += 1;
    } else {
      await finish(o.rows, "failed");
      result.skipped += o.rows.length;
    }
  }
  return result;
}

/** Send, remember the tickets, and forget devices that are gone. */
async function sendAndRecord(items: { token: string; message: PushMessage }[]): Promise<("ok" | "gone" | "refused" | "retry")[]> {
  if (items.length === 0) return [];
  const results = await sendPushes(items);
  const tickets = results.flatMap((r, i) => (r.status === "ok" ? [{ id: r.ticketId, token: items[i].token }] : []));
  const gone = items.filter((_, i) => results[i].status === "gone").map((i) => i.token);
  if (tickets.length > 0) await prisma.pushTicket.createMany({ data: tickets, skipDuplicates: true });
  if (gone.length > 0) await prisma.pushToken.deleteMany({ where: { token: { in: gone } } });
  return results.map((r) => r.status);
}

// --------------------------------------------------------------- the words

/** The push for one bucket, or null when it no longer applies. */
async function render(userId: string, rows: NotificationOutbox[], muted: Set<string>): Promise<PushMessage | null> {
  const { kind, actorId, groupId } = rows[0];
  if (kind === "monthly_balance") return renderMonthly(userId);

  const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
  const actors = await prisma.user.findMany({
    where: { id: { in: actorIds }, isPlaceholder: false },
    select: { id: true, name: true },
  });
  const names = new Map(actors.map((a) => [a.id, tidy(a.name)]));
  const nameOf = (id: string) => names.get(id) ?? "Someone";
  const relation = new Map<string, Awaited<ReturnType<typeof findFriendship>>>();
  for (const id of actorIds) relation.set(id, await findFriendship(userId, id));
  // Someone who blocked them, or whom they blocked, never reaches the phone.
  const heard = rows.filter((r) => r.actorId && names.has(r.actorId) && relation.get(r.actorId)?.status !== "BLOCKED");
  if (heard.length === 0 || !actorId) return null;
  const friendship = relation.get(actorId);
  const actor = nameOf(actorId);

  if (kind === "friend_request") {
    if (friendship?.status !== "PENDING" || friendship.requestedById !== actorId) return null;
    return { title: "New friend request", body: `${actor} wants to split expenses with you.`, data: { type: "friend_request", friendId: actorId } };
  }
  if (kind === "friend_accepted") {
    if (friendship?.status !== "ACCEPTED") return null;
    return { title: "Friend request accepted", body: `${actor} accepted your friend request.`, data: { type: "friend", friendId: actorId } };
  }

  const group = groupId
    ? await prisma.group.findUnique({
        where: { id: groupId },
        select: { name: true, members: { where: { userId: { in: [userId, actorId] } } } },
      })
    : null;
  const mine = group?.members.find((m) => m.userId === userId);

  if (kind === "group_invite") {
    if (!group || !groupId || mine?.status !== "INVITED" || mine.inviteSuppressed || mine.invitedById !== actorId) return null;
    return { title: "Group invitation", body: `${actor} invited you to ${tidy(group.name)}.`, data: { type: "group_invite", groupId } };
  }
  if (kind === "group_joined") {
    if (!group || !groupId || mine?.status !== "MEMBER" || muted.has(groupId)) return null;
    if (group.members.find((m) => m.userId === actorId)?.status !== "MEMBER") return null;
    return { title: tidy(group.name), body: `${actor} accepted your invitation and joined.`, data: { type: "group", groupId } };
  }

  // From here on it is about money. Outside a group, someone whose friend
  // request is still unanswered cannot reach the phone this way.
  const stranger = (r: NotificationOutbox) => {
    const f = relation.get(r.actorId!);
    return !r.groupId && f?.status === "PENDING" && f.requestedById === r.actorId;
  };
  const known = heard.filter((r) => !stranger(r));
  if (known.length === 0) return null;
  if (isExpenseKind(kind)) return renderExpenses(userId, known, nameOf, group, mine?.status === "MEMBER", muted);
  return renderPayment(userId, known, actor, actorId);
}

async function renderExpenses(
  userId: string,
  rows: NotificationOutbox[],
  nameOf: (id: string) => string,
  group: { name: string } | null,
  isMember: boolean,
  muted: Set<string>,
): Promise<PushMessage | null> {
  const { groupId, actorId } = rows[0];
  if (groupId && (!group || !isMember || muted.has(groupId))) return null;
  const expenses = await prisma.expense.findMany({
    where: { id: { in: rows.flatMap((r) => r.subjectId ?? []) } },
    select: { id: true, voidedAt: true },
  });
  const voided = new Map(expenses.map((e) => [e.id, e.voidedAt !== null]));
  const changes = rows
    .filter((r) => r.subjectId && voided.has(r.subjectId))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((r) => ({ kind: r.kind as ExpenseChange["kind"], expenseId: r.subjectId!, actorId: r.actorId!, voided: voided.get(r.subjectId!)! }));
  const text = expenseBatchText(changes, nameOf);
  if (!text) return null;
  const only = new Set(changes.map((c) => c.expenseId)).size === 1 ? { expenseId: changes[0].expenseId } : null;
  return groupId && group
    ? { title: tidy(group.name), body: `${text}.`, data: { type: "group_expenses", groupId, ...only } }
    : { title: "Shared expenses", body: `${text} with you.`, data: { type: "friend_expenses", friendId: actorId!, ...only } };
}

async function renderPayment(userId: string, rows: NotificationOutbox[], actor: string, actorId: string): Promise<PushMessage | null> {
  const kind = rows[0].kind as NotificationKind;
  const payments = await prisma.settlement.findMany({
    where: { id: { in: rows.flatMap((r) => r.subjectId ?? []) }, OR: [{ fromUserId: userId }, { toUserId: userId }] },
  });
  const data = (s: { id: string }): Record<string, string> => ({ type: "payment", settlementId: s.id, friendId: actorId });

  if (kind === "payment_recorded" || kind === "payment_reminder") {
    const waiting = payments.filter((s) => s.status === "PENDING" && s.recordedById !== userId);
    if (waiting.length === 0) return null;
    const what = waiting.length === 1 ? "a payment" : `${waiting.length} payments`;
    return kind === "payment_recorded"
      ? { title: "Payment to confirm", body: `${actor} recorded ${what} with you.`, data: data(waiting[0]) }
      : { title: "Still waiting for you", body: `${actor} needs you to confirm ${what}.`, data: data(waiting[0]) };
  }

  const s = payments[0];
  if (!s) return null;
  const message = (title: string, body: string) => ({ title, body, data: data(s) });
  switch (kind) {
    case "payment_confirmed":
      return s.status === "CONFIRMED" ? message("Payment confirmed", `${actor} confirmed the payment you recorded.`) : null;
    case "payment_rejected":
      return s.status === "VOIDED" ? message("Payment rejected", `${actor} rejected the payment you recorded.`) : null;
    case "payment_void_requested":
      return s.status === "VOID_REQUESTED" && s.voidRequestedById === actorId
        ? message("Request to void a payment", `${actor} asked to void a payment you both confirmed.`)
        : null;
    case "payment_void_agreed":
      return s.status === "VOIDED" ? message("Payment voided", `${actor} agreed to void the payment.`) : null;
    case "payment_void_declined":
      return s.status === "CONFIRMED" ? message("Payment kept", `${actor} declined to void the payment.`) : null;
    default:
      return null;
  }
}

/** How many people there is an open balance with. No figures: this shows
 *  on a lock screen. Null when settled up. */
async function renderMonthly(userId: string): Promise<PushMessage | null> {
  const [me, expenses, settlements] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { defaultCurrency: true } }),
    getMyExpenses(userId),
    getMySettlements(userId),
  ]);
  if (!me) return null;
  const nets = pairwiseNets(
    userId,
    expenses.map((e) => expenseToCurrency(e, me.defaultCurrency)),
    settlements.map((s) => settlementToCurrency(s, me.defaultCurrency)),
  );
  const open = [...nets.values()].filter((v) => v !== 0).length;
  if (open === 0) return null;
  return {
    title: "Your monthly balances",
    body: `You have an open balance with ${open === 1 ? "1 person" : `${open} people`}.`,
    data: { type: "monthly_balance" },
  };
}

// -------------------------------------------------------------- daily work

/** Queue this month's summary for everyone who wants one. */
export async function queueMonthly(now = new Date()): Promise<number> {
  const users = await prisma.user.findMany({
    where: {
      isPlaceholder: false,
      isSuspended: false,
      pushTokens: { some: {} },
      OR: [{ notificationPreference: null }, { notificationPreference: { monthly: true } }],
    },
    select: { id: true, notificationPreference: { select: { timeZone: true } } },
  });
  const rows = users.flatMap((u) => {
    const zone = u.notificationPreference?.timeZone;
    const dedupeKey = monthlyKey(now, zone);
    return dedupeKey ? [{ userId: u.id, kind: "monthly_balance", dedupeKey, sendAfter: nextAllowed(now, zone), createdAt: now }] : [];
  });
  if (rows.length === 0) return 0;
  return (await prisma.notificationOutbox.createMany({ data: rows, skipDuplicates: true })).count;
}

/** Ask what became of earlier pushes and forget devices that are gone.
 *  Receipts are ready after about 15 minutes and kept for a day. */
export async function checkReceipts(now = new Date()): Promise<number> {
  const tickets = await prisma.pushTicket.findMany({
    where: { createdAt: { lt: new Date(now.getTime() - 15 * MINUTE) } },
    take: 5000,
    orderBy: { createdAt: "asc" },
  });
  if (tickets.length === 0) return 0;
  const receipts = await readReceipts(tickets.map((t) => t.id));
  if (!receipts) return 0;
  const gone = new Set(receipts.gone);
  const tokens = tickets.filter((t) => gone.has(t.id)).map((t) => t.token);
  const removed = await prisma.pushToken.deleteMany({ where: { token: { in: tokens } } });
  await prisma.pushTicket.deleteMany({ where: { id: { in: receipts.done } } });
  return removed.count;
}

export async function runNotificationJob(now = new Date()) {
  if (!pushSendingEnabled()) return { enabled: false as const };
  const monthlyQueued = await queueMonthly(now);
  const delivered = await deliverDue(now);
  const devicesRemoved = await checkReceipts(now);
  await prisma.pushTicket.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 2 * DAY) } } });
  // Long enough that this month's summary cannot be queued twice.
  await prisma.notificationOutbox.deleteMany({ where: { finishedAt: { lt: new Date(now.getTime() - 45 * DAY) } } });
  // The app registers again every time it opens, so a device this quiet
  // is signed out or abandoned.
  const abandoned = await prisma.pushToken.deleteMany({ where: { lastSeenAt: { lt: new Date(now.getTime() - 60 * DAY) } } });
  return { enabled: true as const, monthlyQueued, ...delivered, devicesRemoved: devicesRemoved + abandoned.count };
}

// ---------------------------------------------------------------- security

const SECURITY_TEXT = {
  new_device: { title: "New sign-in", body: "Your account was signed in to from a new device. If this wasn't you, change your password." },
  new_location: { title: "New sign-in", body: "Your account was signed in to from a new location. If this wasn't you, change your password." },
  password_changed: { title: "Password changed", body: "Your SplitMojo password was changed. If this wasn't you, reset it now." },
} as const;

/** Straight to the devices: no queue, no preferences, no quiet hours. The
 *  matching email is sent separately and does not depend on this. */
async function sendSecurity(tokens: string[], kind: keyof typeof SECURITY_TEXT): Promise<void> {
  const message = { ...SECURITY_TEXT[kind], data: { type: "security" } };
  await sendAndRecord(tokens.filter(isExpoToken).map((token) => ({ token, message })));
}

export async function notifySignIn(userId: string, kind: "new_device" | "new_location"): Promise<void> {
  if (!pushSendingEnabled()) return;
  await runAfterResponse("notify_sign_in", async () => {
    const tokens = await prisma.pushToken.findMany({ where: { userId }, select: { token: true } });
    await sendSecurity(tokens.map((t) => t.token), kind);
  });
}

/** Unregister every device of an account whose sessions were just revoked:
 *  a signed-out phone must not go on showing its notifications. The app
 *  registers again when someone signs in or next opens it. */
export async function forgetDevices(userId: string): Promise<string[]> {
  try {
    const rows = await prisma.pushToken.findMany({ where: { userId }, select: { token: true } });
    await prisma.pushToken.deleteMany({ where: { userId } });
    return rows.map((r) => r.token);
  } catch (error) {
    reportAuthFailure("forget_devices", error);
    return [];
  }
}

/** After a password change or reset: sign the phones out of push, then
 *  tell the owner by email and on those same phones. */
export async function passwordWasChanged(user: { id: string; email: string }): Promise<void> {
  const tokens = await forgetDevices(user.id);
  const when = new Date().toUTCString();
  await runAfterResponse("password_changed_notice", async () => {
    const sent = await sendEmail({
      to: user.email,
      subject: "Your SplitMojo password was changed",
      html: passwordChangedEmailHtml(when, `${getAppUrl()}/forgot-password`),
    });
    if (pushSendingEnabled()) await sendSecurity(tokens, "password_changed");
    if (!sent.ok) throw new Error("password changed email failed");
  });
}

/** Part of deleting an account: the user row survives as a tombstone, so
 *  nothing here is removed by a cascade. */
export async function forgetNotifications(userId: string): Promise<void> {
  try {
    await prisma.notificationOutbox.deleteMany({ where: { OR: [{ userId }, { actorId: userId }] } });
    await prisma.notificationGroupMute.deleteMany({ where: { userId } });
    await prisma.notificationPreference.deleteMany({ where: { userId } });
  } catch (error) {
    reportAuthFailure("forget_notifications", error);
  }
}
