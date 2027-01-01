"use server";
import { createHash } from "crypto";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { computeSplit, itemizedSplits } from "@/lib/splits";
import {
  composeSplit, legacyItemizedBreakdown,
  type ChargeInput, type CompositionMode, type CompositionResult,
} from "@/lib/composition";
import {
  attachReceipts, chargeRows, parseChargesForm, parseReceiptRole,
  recomposeExpense, removeAllReceipts, splitRows, VersionConflictError,
  type ReceiptFileInput,
} from "@/lib/composition-server";
import { FormValidationError } from "@/lib/form-errors";
import { netBetween } from "@/lib/balances";
import { allocateScopes, type ScopeKey } from "@/lib/scopes";
import { canSettleWith, loadPairLedger, paidColumns, pairScopes, payInQuote } from "@/lib/settle-ledger";
import { assertCanUpload, canGrantTripPass, tripPassExpiry } from "@/lib/pro";
import { storage } from "@/lib/storage";
import { ocrReceipt } from "@/lib/ocr";
import { decideAddFriend, isValidEmail, normalizeEmail, normalizePair } from "@/lib/friends";
import { checkActionThrottle, clientIp, recordAction } from "@/lib/ratelimit";
import { flashUrl, settingsFlashUrl, type FlashCode } from "@/lib/flash";
import { AUTH_FORM_ECHO_MAX_AGE_S, FRIEND_ADD_ECHO_COOKIE, GROUP_INVITE_ECHO_COOKIE, serializeAuthFormEcho } from "@/lib/auth-form-echo";
import { summarizeGroupInviteOutcomes, type GroupInviteOutcome } from "@/lib/group-page";
import { getAppUrl, sendEmail, friendInviteEmailHtml, friendRequestEmailHtml, groupInviteEmailHtml } from "@/lib/mail";
import { issueVerificationToken } from "@/lib/email-tokens";
import { areFriends, findFriendship, getMyExpense, resolveUserByEmail } from "@/lib/data";
import { expenseCrossesBlock, isBlockedPair, isBlockedWithAny } from "@/lib/blocks";
import { displayPaymentHandle, PAYMENT_PROVIDER_LABEL, validatePaymentHandles, type PaymentHandlesFormState, type PaymentProvider } from "@/lib/payment-handoff";
import { expensePeople, notify } from "@/lib/notifications";
import {
  expenseClaimPayload, findIdempotencyReplay, idempotencyClaim, IdempotencyConflictError,
  isUniqueViolation, replayAfterRace, settlementClaimPayload,
  type IdempotencyClaim, type IdempotencyKind,
} from "@/lib/idempotency";
import {
  assertValidUpload, capString, parseAmountCents, parseCurrency, parseDate, parseExactMinor, requireString, safeBackPath, tryParseAmountCents,
  MAX_CATEGORY_LEN, MAX_DESCRIPTION_LEN, MAX_GROUP_INVITEES, MAX_GROUP_NAME_LEN, MAX_NOTES_LEN, MAX_NAME_LEN,
} from "@/lib/validate";

// ---------------------------------------------------------------------------
// Security rule for this whole file: identity ALWAYS comes from the session
// (requireUser). No action accepts a userId from the client as "who I am".
// Client-supplied ids are only ever *targets* (payer, participants, friend)
// and are validated against the session user's groups/friendships.
// ---------------------------------------------------------------------------

/** Amount from a form (#334): a negative, zero, malformed, or
 *  sub-minor-unit amount is a user-correctable error, so it redirects
 *  back with a readable flash message instead of crashing the action
 *  with a 500 (mirrors parseCurrencyForm). Validity rules themselves
 *  are unchanged — no silent rounding. */
function parseAmountForm(raw: FormDataEntryValue | null, currency: string, backPath: string): number {
  try {
    return parseAmountCents(raw, currency);
  } catch {
    redirect(flashUrl(backPath, "error", "amount_invalid"));
  }
}

/** Currency from a form: an unsupported code is a user-correctable
 *  error, so it redirects back with a flash message instead of
 *  crashing the action (ux-audit #100). */
function parseCurrencyForm(raw: FormDataEntryValue | null, backPath: string): string {
  try {
    return parseCurrency(raw);
  } catch {
    redirect(flashUrl(backPath, "error", "invalid_currency"));
  }
}

/** Idempotency claim for a form submit (#347): the hidden key the form
 *  instance generated, bound to a hash of the normalized payload. A
 *  malformed key is a readable error, never silently ignored — the
 *  client believed it was protected. No key (no-JS post, older form)
 *  returns null and the create behaves exactly as before. */
function claimFromForm(formData: FormData, payload: unknown, backPath: string): IdempotencyClaim | null {
  try {
    return idempotencyClaim(formData.get("idempotencyKey"), payload);
  } catch {
    return redirect(flashUrl(backPath, "error", "duplicate_submit_conflict"));
  }
}

/** Replay lookup for a form submit: the already-created resource ids
 *  when this exact submit succeeded before, null when it has not.
 *  Same key with different details redirects with a readable error. */
async function replayFromForm(
  meId: string,
  kind: IdempotencyKind,
  claim: IdempotencyClaim | null,
  backPath: string,
): Promise<string[] | null> {
  if (!claim) return null;
  try {
    const record = await findIdempotencyReplay(meId, kind, claim);
    return record ? record.resourceIds : null;
  } catch (e) {
    if (e instanceof IdempotencyConflictError) {
      redirect(flashUrl(backPath, "error", "duplicate_submit_conflict"));
    }
    throw e;
  }
}

/** Group co-membership implies an ACCEPTED friendship.
 *  Never resurrects a BLOCKED pair: returns false when a block exists. */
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

/** Invitations used to be dead ends for people without an account: the
 *  placeholder and the pending request/invitation were created, but the
 *  invitee was never told — no email, no link, no way to join. Now, when
 *  an invite targets an account with no password yet (a placeholder, or a
 *  signup that was never finished), the invitee is emailed a setup link;
 *  setting a password claims the account with the request/invitation
 *  already waiting. Best-effort by design: a mail failure never changes
 *  what the inviter sees (F3 — the response is identical either way). */
async function sendSetupInvite(
  target: { id: string; email: string; passwordHash: string | null },
  build: (link: string) => { subject: string; html: string },
): Promise<void> {
  if (target.passwordHash) return;
  try {
    const raw = await issueVerificationToken(target.id);
    const link = `${getAppUrl()}/verify-email?token=${raw}`;
    const { subject, html } = build(link);
    await sendEmail({ to: target.email, subject, html });
  } catch (err) {
    console.error("setup invite email failed:", err);
  }
}

// --- Friends ---------------------------------------------------------------

export async function addFriendForm(formData: FormData) {
  const me = await requireUser();
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  // #309: an error must not wipe the typed email. It rides back in a
  // short-lived httpOnly cookie (the #178 auth pattern), never the
  // URL, and only on error paths — notice outcomes (request sent /
  // already friends / accepted) stay identical for every target
  // case, so preservation can never become an account oracle.
  const errorBack = async (code: "friend_add_throttled" | "invalid_email" | "own_email"): Promise<never> => {
    try {
      (await cookies()).set(FRIEND_ADD_ECHO_COOKIE, serializeAuthFormEcho({ email }), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/friends",
        maxAge: AUTH_FORM_ECHO_MAX_AGE_S,
      });
    } catch {
      // Echo is a convenience; the error redirect stands without it.
    }
    redirect(flashUrl("/friends", "error", code));
  };
  if (await checkActionThrottle("friend_add", me.email)) {
    await errorBack("friend_add_throttled");
  }
  const existing = await prisma.user.findUnique({ where: { email } }).catch(() => null);
  // Self-add must reach decideAddFriend's "self" branch (own_email
  // flash), never the pair lookup (ux-audit #65).
  const friendship = existing && existing.id !== me.id ? await findFriendship(me.id, existing.id) : null;
  const decision = decideAddFriend({
    myId: me.id,
    myEmail: me.email,
    email,
    existingUser: existing ? { id: existing.id, email: existing.email, isPlaceholder: existing.isPlaceholder } : null,
    friendship: friendship ? { status: friendship.status, requestedById: friendship.requestedById } : null,
  });
  if (decision.kind === "invalid-email") await errorBack("invalid_email");
  if (decision.kind === "self") await errorBack("own_email");
  if (decision.kind === "already-friends") redirect(flashUrl("/friends", "notice", "already_friends"));
  if (decision.kind === "accept-theirs") {
    await prisma.friendship.update({ where: { id: friendship!.id }, data: { status: "ACCEPTED" } });
    await notify({ kind: "friend_accepted", to: [decision.userId], actorId: me.id });
    await recordAction("friend_add", me.email, clientIp(await headers()));
    revalidatePath("/friends");
    redirect(flashUrl("/friends", "notice", "friend_request_accepted"));
  }
  // F1 + F3: sending a request. The outcome message is IDENTICAL whether
  // the target is a registered user, a brand-new placeholder, an already
  // pending request, or a pair with a block (which silently no-ops) — the
  // response never reveals which case it was.
  const sent = flashUrl("/friends", "notice", "friend_request_sent");
  if (decision.kind === "blocked" || decision.kind === "already-requested") {
    redirect(sent);
  }
  const target = decision.kind === "request-existing" ? existing! : (await resolveUserByEmail(email)).user;
  const [a, b] = normalizePair(me.id, target.id);
  await prisma.friendship.upsert({
    where: { userAId_userBId: { userAId: a, userBId: b } },
    create: { userAId: a, userBId: b, status: "PENDING", requestedById: me.id },
    update: {},
  });
  await recordAction("friend_add", me.email, clientIp(await headers()));
  await notify({ kind: "friend_request", to: [target.id], actorId: me.id });
  if (target.passwordHash) {
    // Existing account holder: they get a friend-request email (the setup
    // invite below only reaches people without an account — for everyone
    // else this request used to be silent, visible only if they happened
    // to open the Friends tab). Same best-effort/F3 rules: a mail failure
    // never changes what the requester sees.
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
  revalidatePath("/friends");
  redirect(sent);
}

/** Accept an incoming friend request (they asked me). */
export async function acceptFriendForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  const friendship = await findFriendship(me.id, friendId);
  if (friendship && friendship.status === "PENDING" && friendship.requestedById === friendId) {
    await prisma.friendship.update({ where: { id: friendship.id }, data: { status: "ACCEPTED" } });
    await notify({ kind: "friend_accepted", to: [friendId], actorId: me.id });
  }
  revalidatePath("/friends");
  revalidatePath("/dashboard");
  // The dashboard's friend-request card posts here too — honor its `back`.
  redirect(formData.get("back") ? safeBackPath(formData.get("back")) : "/friends");
}

/** Decline an incoming friend request: the row is deleted. */
export async function declineFriendForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  const friendship = await findFriendship(me.id, friendId);
  if (friendship && friendship.status === "PENDING" && friendship.requestedById === friendId) {
    await prisma.friendship.delete({ where: { id: friendship.id } });
    // Per the maintainer's decision (Dec 2026): declining does NOT void or change
    // any expenses already split while the request was pending — they
    // stand exactly as recorded. The requester only gets an activity
    // note that the request was declined.
    await prisma.activity.create({
      data: { groupId: null, userId: me.id, type: "friend_request_declined", subjectId: friendId, message: "A friend request was declined", data: {} },
    });
  }
  revalidatePath("/friends");
  revalidatePath("/dashboard");
  revalidatePath("/activity");
  redirect(formData.get("back") ? safeBackPath(formData.get("back")) : "/friends");
}

/** Withdraw an outgoing friend request I sent. */
export async function cancelFriendRequestForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  const friendship = await findFriendship(me.id, friendId);
  if (friendship && friendship.status === "PENDING" && friendship.requestedById === me.id) {
    await prisma.friendship.delete({ where: { id: friendship.id } });
  }
  revalidatePath("/friends");
  redirect("/friends");
}

/** Block a user: ends any friendship/request and silently prevents them
 *  from re-adding me (friend requests and group adds no-op). Unblocking is
 *  the Remove button (deletes the row). */
export async function blockUserForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  if (friendId && friendId !== me.id) {
    const target = await prisma.user.findUnique({ where: { id: friendId }, select: { id: true } });
    if (target) {
      const existing = await findFriendship(me.id, friendId);
      // N4: never overwrite a block the OTHER person created — a BLOCKED
      // row already blocks both directions, and replacing blockedById
      // would hand control of the block to the blocked party.
      const foreignBlock = existing?.status === "BLOCKED" && existing.blockedById !== me.id;
      if (!foreignBlock) {
        const [a, b] = normalizePair(me.id, friendId);
        await prisma.friendship.upsert({
          where: { userAId_userBId: { userAId: a, userBId: b } },
          create: { userAId: a, userBId: b, status: "BLOCKED", blockedById: me.id },
          update: { status: "BLOCKED", blockedById: me.id },
        });
      }
    }
  }
  revalidatePath("/friends");
  redirect("/friends");
}

export async function removeFriendForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  const friendship = await findFriendship(me.id, friendId);
  // N4: a BLOCKED row belongs to whoever created the block. The blocked
  // party must not be able to delete it (that would silently unblock
  // themselves); only the blocker can remove it (via unblock).
  const foreignBlock = friendship?.status === "BLOCKED" && friendship.blockedById !== me.id;
  if (friendship && !foreignBlock) await prisma.friendship.delete({ where: { id: friendship.id } });
  revalidatePath("/friends");
  redirect("/friends");
}

// --- Groups ----------------------------------------------------------------

export async function createGroupForm(formData: FormData) {
  const me = await requireUser();
  if (await checkActionThrottle("group_create", me.email)) {
    throw new Error("you are creating groups too quickly — please wait a while");
  }
  const name = requireString(formData.get("name"), MAX_GROUP_NAME_LEN, "group name");
  const typeRaw = String(formData.get("type") ?? "other");
  const type = ["apartment", "house", "trip", "couple", "other"].includes(typeRaw) ? typeRaw : "other";
  const baseCurrency = parseCurrencyForm(formData.get("baseCurrency"), "/groups");
  const inviteEmails = String(formData.get("inviteEmails") ?? "")
    .split(/[\s,;]+/)
    .map(normalizeEmail)
    .filter((e) => isValidEmail(e) && e !== normalizeEmail(me.email));
  // Cap invitees per request (F3): an uncapped list lets one request mint
  // thousands of placeholder users + friendships (DB bloat, bulk probing).
  if (inviteEmails.length > MAX_GROUP_INVITEES) {
    throw new Error(`at most ${MAX_GROUP_INVITEES} people can be invited at once`);
  }
  const invitees: { user: Awaited<ReturnType<typeof resolveUserByEmail>>["user"]; suppressed: boolean }[] = [];
  for (const email of inviteEmails) {
    const u = (await resolveUserByEmail(email)).user;
    // Someone who blocked me (F1): no membership, no friendship. R11:
    // they still get a (suppressed) invitation row, so the group looks
    // exactly as if they were simply invited — the block stays hidden.
    // #331: suppress when a block exists either direction between the
    // invitee and anyone already going into the group (creator or an
    // earlier invitee), not only the inviter.
    const goingIn = [me.id, ...invitees.filter((i) => !i.suppressed).map((i) => i.user.id)];
    invitees.push({ user: u, suppressed: await isBlockedWithAny(u.id, goingIn) });
  }
  // N2: invitees start as INVITED — membership (and friendship) begins
  // only when they accept. Until then they see an invitation, accrue no
  // splits, and the group does not appear in their group list.
  const group = await prisma.group.create({
    data: {
      name, type, baseCurrency,
      members: {
        create: [
          { userId: me.id, status: "MEMBER" },
          ...[...new Map(invitees.map((i) => [i.user.id, i])).values()].map((i) => ({ userId: i.user.id, status: "INVITED" as const, invitedById: me.id, inviteSuppressed: i.suppressed })),
        ],
      },
      activities: { create: { userId: me.id, type: "group_created", message: `Group "${name}" created`, data: {} } },
    },
  });
  await recordAction("group_create", me.email, clientIp(await headers()));
  await notify({ kind: "group_invite", to: invitees.filter((i) => !i.suppressed).map((i) => i.user.id), actorId: me.id, groupId: group.id });
  // Email a setup link to invitees who have no account yet (the same
  // dead-end fix as friend invites). Suppressed invitations (a block)
  // never email — the invitee must not learn anything.
  const emailedInvitees = new Set<string>();
  for (const i of invitees) {
    if (i.suppressed || emailedInvitees.has(i.user.id)) continue;
    emailedInvitees.add(i.user.id);
    await sendSetupInvite(i.user, (link) => ({
      subject: `${me.name} invited you to the group "${name}" on SplitMojo`,
      html: groupInviteEmailHtml(me.name, name, link),
    }));
  }
  revalidatePath("/groups");
  redirect(`/groups/${group.id}`);
}


async function inviteGroupMember(
  me: Awaited<ReturnType<typeof requireUser>>,
  groupId: string,
  email: string,
): Promise<GroupInviteOutcome> {
  if (!isValidEmail(email) || email === normalizeEmail(me.email)) return "invalid";
  const { user } = await resolveUserByEmail(email);
  // R10: a previous DECLINE of this group is final — no re-invites.
  const prior = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: user.id, groupId } } });
  if (prior?.status === "DECLINED") return "declined";
  // #323: already a member — truthful notice, zero side effects (no
  // activity, notification, or email claiming an invitation exists).
  // Before the block check, so block state can never leak through a
  // different answer for an existing member.
  if (prior?.status === "MEMBER") return "already-member";
  const memberRows = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" }, select: { userId: true } });
  if (await isBlockedWithAny(user.id, memberRows.map((m) => m.userId))) {
    // A block exists between the invitee and a current member (#331) —
    // possibly not me. R11: previously the invite silently vanished and
    // the members list showed nothing — which told the inviter they
    // were blocked. Now a suppressed invitation is recorded: it looks
    // exactly like a pending invite to the inviter and the group, but
    // it is never surfaced to the invitee anywhere.
    await prisma.groupMember.upsert({
      where: { userId_groupId: { userId: user.id, groupId } },
      create: { userId: user.id, groupId, status: "INVITED", invitedById: me.id, inviteSuppressed: true },
      update: {},
    });
    await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_invited", subjectId: user.id, message: "A new member was invited to the group", data: {} } });
    return "added";
  }
  // N2: an invitation, not instant membership. The friendship is created
  // only when the invitee accepts (acceptGroupInviteForm).
  await prisma.groupMember.upsert({
    where: { userId_groupId: { userId: user.id, groupId } },
    create: { userId: user.id, groupId, status: "INVITED", invitedById: me.id },
    update: {},
  });
  // R1: the activity stores the invitee's ID, never the typed address —
  // the feed renders the person from their current row at read time.
  await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_invited", subjectId: user.id, message: "A new member was invited to the group", data: {} } });
  await recordAction("group_member_add", me.email, clientIp(await headers()));
  await notify({ kind: "group_invite", to: [user.id], actorId: me.id, groupId });
  const groupRow = await prisma.group.findUnique({ where: { id: groupId }, select: { name: true } });
  await sendSetupInvite(user, (link) => ({
    subject: `${me.name} invited you to the group "${groupRow?.name ?? "a group"}" on SplitMojo`,
    html: groupInviteEmailHtml(me.name, groupRow?.name ?? "a group", link),
  }));
  return "added";
}

async function requireGroupMembership(meId: string, groupId: string) {
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: meId, groupId } } });
  if (!membership || membership.status !== "MEMBER") throw new Error("you are not a member of this group");
}

/** #323: preserve the typed invite email across an error redirect
 *  via the #309 echo-cookie pattern — httpOnly, short-lived, scoped
 *  to this group's path, never in the URL. Only the typed address is
 *  echoed, never picker selections. */
async function setGroupInviteEcho(groupId: string, email: string) {
  if (!email) return;
  try {
    (await cookies()).set(GROUP_INVITE_ECHO_COOKIE, serializeAuthFormEcho({ email }), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: `/groups/${groupId}`,
      maxAge: AUTH_FORM_ECHO_MAX_AGE_S,
    });
  } catch {
    // Echo is a convenience; the error redirect stands without it.
  }
}

export async function addGroupMemberForm(formData: FormData) {
  const me = await requireUser();
  if (await checkActionThrottle("group_member_add", me.email)) {
    throw new Error("you are adding members too quickly — please wait a while");
  }
  const groupId = String(formData.get("groupId") ?? "");
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  await requireGroupMembership(me.id, groupId);
  const outcome = await inviteGroupMember(me, groupId, email);
  if (outcome === "already-member") redirect(flashUrl(`/groups/${groupId}?tab=members`, "notice", "member_already_member"));
  if (outcome === "invalid" || outcome === "declined") {
    await setGroupInviteEcho(groupId, email);
    redirect(flashUrl(`/groups/${groupId}?tab=members`, "error", outcome === "invalid" ? "member_email_invalid" : "member_previously_declined"));
  }
  revalidatePath(`/groups/${groupId}`);
  // Non-revealing response (F3): don't confirm the real name behind an
  // arbitrary email to the person adding it. (Co-members see names in the
  // members list by design — that's different from an email->name oracle.)
  redirect(flashUrl(`/groups/${groupId}?tab=members`, "notice", "member_added"));
}

/** Invite several people at once from the participant picker and/or an
 *  email field. Each invitee follows exactly the single-invite rules;
 *  invalid or previously-declined addresses are skipped when at least
 *  one invitation can be recorded. */
export async function addGroupMembersForm(formData: FormData) {
  const me = await requireUser();
  if (await checkActionThrottle("group_member_add", me.email)) {
    throw new Error("you are adding members too quickly — please wait a while");
  }
  const groupId = String(formData.get("groupId") ?? "");
  await requireGroupMembership(me.id, groupId);
  const emails = [
    ...new Set(
      [...formData.getAll("inviteEmails").map(String), String(formData.get("email") ?? "")]
        .join(",")
        .split(/[\s,;]+/)
        .map(normalizeEmail)
        .filter(Boolean),
    ),
  ];
  const typedEmail = normalizeEmail(String(formData.get("email") ?? ""));
  if (emails.length === 0) {
    await setGroupInviteEcho(groupId, typedEmail);
    redirect(flashUrl(`/groups/${groupId}?tab=members`, "error", "member_email_invalid"));
  }
  if (emails.length > MAX_GROUP_INVITEES) {
    throw new Error(`at most ${MAX_GROUP_INVITEES} people can be invited at once`);
  }
  const outcomes: GroupInviteOutcome[] = [];
  for (const email of emails) outcomes.push(await inviteGroupMember(me, groupId, email));
  // #323: honest summary — "Invitation sent" only when one was.
  const summary = summarizeGroupInviteOutcomes(outcomes);
  if (summary === "already-member") {
    redirect(flashUrl(`/groups/${groupId}?tab=members`, "notice", "member_already_member"));
  }
  if (summary === "invalid" || summary === "declined") {
    await setGroupInviteEcho(groupId, typedEmail);
    redirect(flashUrl(`/groups/${groupId}?tab=members`, "error", summary === "invalid" ? "member_email_invalid" : "member_previously_declined"));
  }
  revalidatePath(`/groups/${groupId}`);
  redirect(flashUrl(`/groups/${groupId}?tab=members`, "notice", "member_added"));
}

/** Accept a group invitation (N2): membership starts now, and the
 *  friendship with the inviter becomes ACCEPTED (co-membership model) —
 *  never before acceptance, and never across a block. */
export async function acceptGroupInviteForm(formData: FormData) {
  const me = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  if (!membership || membership.status !== "INVITED" || membership.inviteSuppressed) throw new Error("no pending invitation for this group");
  // #331: re-check at accept time — a block may have been created after
  // the invitation. Suppress the invitation and answer exactly as if
  // there were no pending invitation, so the block is never revealed.
  const memberRows = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" }, select: { userId: true } });
  if (await isBlockedWithAny(me.id, memberRows.map((m) => m.userId))) {
    await prisma.groupMember.update({
      where: { userId_groupId: { userId: me.id, groupId } },
      data: { inviteSuppressed: true },
    });
    throw new Error("no pending invitation for this group");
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
  revalidatePath("/dashboard");
  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}`);
}

/** Decline a group invitation (N2 + R10): the row is kept as DECLINED —
 *  no membership, no friendship, no debt — and the group cannot be
 *  re-offered to me by re-inviting (addGroupMemberForm refuses). Before
 *  R10 the row was deleted, so an inviter could re-invite endlessly. */
export async function declineGroupInviteForm(formData: FormData) {
  const me = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  await prisma.groupMember.updateMany({
    where: { userId: me.id, groupId, status: "INVITED", inviteSuppressed: false },
    data: { status: "DECLINED" },
  });
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

/** Leave a group (F1): removes my membership. My past expenses stay as
 *  history (balances with remaining members are preserved). */
export async function leaveGroupForm(formData: FormData) {
  const me = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  if (membership) {
    await prisma.groupMember.delete({ where: { userId_groupId: { userId: me.id, groupId } } });
    await prisma.activity.create({ data: { groupId, userId: me.id, type: "member_left", message: "A member left the group", data: {} } });
  }
  revalidatePath("/groups");
  redirect(flashUrl("/groups", "notice", "group_left"));
}

// --- Expenses --------------------------------------------------------------

interface CreateExpenseInput {
  groupId: string | null;
  description: string;
  amountInCents: number;
  currency: string;
  paidById: string;
  category: string;
  /** Omitted = schema default (now), the group form's old behavior. */
  date?: Date;
  notes: string | null;
  participantIds: string[]; // split participants (may exclude the payer)
  splitMode?: CompositionMode;
  splitValues?: Record<string, number>; // per-user: exact cents | percentage | share weight
  /** Share weights remembered from the Shares tab, for a per-charge
   *  "by shares" override while another mode is active (#360). */
  shareWeights?: Record<string, number>;
  /** #360 charge lines (tax/tip/fees/discounts). When the caller sends
   *  composition (charges, or mode "items" via the new form), splits
   *  and breakdowns come from composeSplit. */
  charges?: ChargeInput[];
  composition?: boolean;
  /** Item-driven splits computed by the caller (legacy scan flow).
   *  When set, these replace the mode-based split; validated below. */
  itemSplits?: { userId: string; amountOwedInCents: number }[];
  /** Reviewed scan items, stored in the same transaction as the
   *  expense (#347) so a duplicate submit can never double them. */
  scannedItems?: { description: string; amountInCents: number; assignedToUserIds: string[] }[];
  /** Idempotency claim for this submit (#347); null = unkeyed. */
  claim?: IdempotencyClaim | null;
}

/** The expense a previous identical submit already created, loaded
 *  with its splits; null when this submit has not succeeded before.
 *  Checked before scope validation: a genuine retry must replay even
 *  if friendships/memberships moved since the first save. */
async function replayedExpense(meId: string, claim: IdempotencyClaim | null | undefined) {
  if (!claim) return null;
  let record;
  try {
    record = await findIdempotencyReplay(meId, "expense", claim);
  } catch (e) {
    if (e instanceof IdempotencyConflictError) {
      throw new FormValidationError("duplicate_submit_conflict", e.message);
    }
    throw e;
  }
  if (!record) return null;
  const expense = await prisma.expense.findUnique({
    where: { id: record.resourceIds[0] ?? "" },
    include: { splits: true },
  });
  if (!expense) {
    throw new FormValidationError("duplicate_submit_conflict", "the original expense no longer exists");
  }
  return expense;
}

async function createExpense(meId: string, input: CreateExpenseInput) {
  const replay = await replayedExpense(meId, input.claim);
  if (replay) return { expense: replay, replayed: true };
  input.description = requireString(input.description, MAX_DESCRIPTION_LEN, "description");
  input.category = capString(input.category || "General", MAX_CATEGORY_LEN, "category") || "General";
  input.currency = parseCurrency(input.currency);
  if (input.notes) input.notes = capString(input.notes, MAX_NOTES_LEN, "notes");
  if (!Number.isInteger(input.amountInCents) || input.amountInCents <= 0) throw new Error("amount must be positive integer cents");
  if (input.participantIds.length === 0) throw new Error("at least one participant is required");
  let allowedIds: Set<string>;
  if (input.groupId) {
    // N2: only ACCEPTED members can be charged — an invited (not yet
    // accepted) member accrues no splits and no debt.
    const members = await prisma.groupMember.findMany({ where: { groupId: input.groupId, status: "MEMBER" } });
    if (!members.some((m) => m.userId === meId)) throw new Error("you are not a member of this group");
    allowedIds = new Set(members.map((m) => m.userId));
  } else {
    // Friend expense: participants must be me, my ACCEPTED friends, or a
    // PENDING request in either direction (adopted
    // Dec 2026: a pending request no longer blocks splitting — the other
    // person can accept whenever, and declining does NOT erase expenses
    // already recorded; it only ends the request). Strangers (no
    // friendship row) and BLOCKED rows grant no rights.
    const friendships = await prisma.friendship.findMany({ where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: meId }, { userBId: meId }] } });
    allowedIds = new Set([meId, ...friendships.map((f) => (f.userAId === meId ? f.userBId : f.userAId))]);
    // #226: a pending friend may share (and then may pay), but may not
    // be the payer from outside the split — that silently created a
    // balance owed to someone whose request was never accepted.
    const pendingIds = new Set(
      friendships.filter((f) => f.status === "PENDING").map((f) => (f.userAId === meId ? f.userBId : f.userAId)),
    );
    if (pendingIds.has(input.paidById) && !input.participantIds.includes(input.paidById)) {
      throw new FormValidationError("expense_invalid", "payer has a pending friend request and is not in the split");
    }
  }
  for (const id of [...input.participantIds, input.paidById]) {
    if (!allowedIds.has(id)) throw new Error("participant is not in scope for this expense");
  }
  // #331 defense in depth: even inside a shared group, a new charge
  // directly across a block is refused with neutral copy.
  if (await expenseCrossesBlock(meId, input.paidById, input.participantIds)) {
    throw new FormValidationError("expense_invalid", "this expense can't be recorded with the selected people");
  }
  // Adopted Dec 5, 2026 at the owner's direction,
  // superseding the R11 pairwise rule: in a friend expense, participants
  // only need to be connected to the CREATOR — two of my friends who are
  // not friends with each other can share an expense I create, and they
  // see each other only inside that expense.
  const uniqueParticipants = [...new Set(input.participantIds)];
  const mode = input.splitMode ?? "equal";
  const values = input.splitValues ?? {};
  const payload = mode === "exact"
    ? uniqueParticipants.map((userId) => ({ userId, amountOwedInCents: values[userId] ?? 0 }))
    : mode === "percentage"
      ? uniqueParticipants.map((userId) => ({ userId, percentage: values[userId] ?? 0 }))
      : mode === "shares"
        ? uniqueParticipants.map((userId) => ({ userId, shares: values[userId] ?? 1 }))
        : uniqueParticipants;
  let splits;
  let composed: CompositionResult | null = null;
  if (input.composition) {
    // #360: charges follow the split basis; the final total is
    // canonical and any gap is an explicit unaccounted charge.
    try {
      composed = composeSplit({
        totalInCents: input.amountInCents,
        mode,
        participantIds: uniqueParticipants,
        values,
        shareWeights: input.shareWeights,
        items: input.scannedItems ?? [],
        charges: input.charges ?? [],
      });
    } catch (e) {
      throw new FormValidationError("expense_invalid", e instanceof Error ? e.message : "invalid split");
    }
    if (composed.splits.some((share) => share.amountOwedInCents < 0)) {
      throw new FormValidationError("expense_invalid", "a discount cannot push anyone below zero");
    }
    splits = composed.splits;
  } else if (input.itemSplits) {
    const sum = input.itemSplits.reduce((acc, share) => acc + share.amountOwedInCents, 0);
    const valid = sum === input.amountInCents
      && input.itemSplits.every((share) => uniqueParticipants.includes(share.userId)
        && Number.isInteger(share.amountOwedInCents) && share.amountOwedInCents >= 0);
    if (!valid) throw new FormValidationError("expense_invalid", "item splits do not add up to the total");
    splits = input.itemSplits;
  } else {
    try {
      splits = computeSplit(input.amountInCents, mode as "equal" | "exact" | "percentage" | "shares", payload);
    } catch (e) {
      throw new FormValidationError("expense_invalid", e instanceof Error ? e.message : "invalid split");
    }
  }
  // One transaction: expense + splits + scan items + activity + the
  // idempotency record. A concurrent duplicate loses on the record's
  // unique constraint and its whole transaction rolls back — exactly
  // one expense, one set of items, one activity line survives (#347).
  let expense;
  try {
    expense = await prisma.$transaction(async (tx) => {
      const created = await tx.expense.create({
        data: {
          groupId: input.groupId, description: input.description.trim(), amountInCents: input.amountInCents,
          currency: input.currency, paidById: input.paidById, category: input.category,
          ...(input.date ? { date: input.date } : {}), notes: input.notes,
          splitMode: input.composition ? mode : input.itemSplits ? "items" : mode,
          splitValues: mode === "exact" || mode === "percentage" || mode === "shares" ? values : undefined,
          splits: {
            create: composed
              ? splitRows("", composed).map(({ expenseId: _drop, ...row }) => row)
              : splits,
          },
          charges: composed
            ? { create: chargeRows("", composed).map(({ expenseId: _drop, ...row }) => row) }
            : undefined,
          items: {
            create: (input.scannedItems ?? []).map((item) => ({
              description: item.description,
              amountInCents: item.amountInCents,
              assignedToUserIds: item.assignedToUserIds,
              assignedToUserId: item.assignedToUserIds.length === 1 ? item.assignedToUserIds[0] : null,
            })),
          },
        },
        include: { splits: true },
      });
      if (input.claim) {
        await tx.idempotencyRecord.create({
          data: {
            userId: meId, kind: "expense", key: input.claim.key,
            payloadHash: input.claim.hash, resourceIds: [created.id],
          },
        });
      }
      await tx.activity.create({
        data: { groupId: input.groupId, userId: meId, type: "expense_added", subjectId: created.paidById, message: `Expense "${created.description}" added`, data: { description: created.description } },
      });
      return created;
    });
  } catch (e) {
    if (input.claim && isUniqueViolation(e)) {
      // Lost the race: replay the winner instead of erroring.
      try {
        await replayAfterRace(meId, "expense", input.claim, e);
      } catch (raceError) {
        if (raceError instanceof IdempotencyConflictError) {
          throw new FormValidationError("duplicate_submit_conflict", raceError.message);
        }
        throw raceError;
      }
      const winner = await replayedExpense(meId, input.claim);
      if (winner) return { expense: winner, replayed: true };
    }
    throw e;
  }
  await notify({ kind: "expense_added", to: expensePeople(expense), actorId: meId, groupId: input.groupId, subjectId: expense.id });
  return { expense, replayed: false };
}

/** Parse the scan flow's reviewed line items from the form payload.
 *  Anything malformed is dropped; assignments are filtered to the
 *  split participants so a crafted payload can't assign items (and
 *  therefore debt) to people outside the expense. */
function parseScannedItems(
  raw: FormDataEntryValue | null,
  participantIds: string[],
): { description: string; amountInCents: number; assignedToUserIds: string[] }[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(participantIds);
    return parsed
      .slice(0, 60)
      .map((it) => {
        const o = it as { description?: unknown; amountInCents?: unknown; assignedToUserIds?: unknown };
        const assigned = Array.isArray(o.assignedToUserIds)
          ? [...new Set(o.assignedToUserIds.map(String).filter((id) => allowed.has(id)))]
          : [];
        return {
          description: String(o.description ?? "").trim().slice(0, 200),
          amountInCents: Number(o.amountInCents),
          assignedToUserIds: assigned,
        };
      })
      .filter((r) => r.description.length >= 2 && Number.isInteger(r.amountInCents) && r.amountInCents > 0);
  } catch {
    return [];
  }
}

/** Remembered per-mode inputs (#360): switching split modes in the
 *  form preserves exact/percent/share values, and a per-charge
 *  "by shares" override needs the share weights even while another
 *  mode is active. The form sends them as one JSON field. */
function parseRememberedValues(
  formData: FormData,
  participantIds: string[],
): { exact: Record<string, number>; percentage: Record<string, number>; shares: Record<string, number> } {
  const empty = { exact: {}, percentage: {}, shares: {} } as {
    exact: Record<string, number>; percentage: Record<string, number>; shares: Record<string, number>;
  };
  const raw = formData.get("splitValuesAll");
  if (typeof raw !== "string" || !raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    for (const key of ["exact", "percentage", "shares"] as const) {
      for (const pid of participantIds) {
        const value = Number(parsed?.[key]?.[pid]);
        if (Number.isInteger(value) && value >= 0 && value <= 100_000_000) empty[key][pid] = value;
      }
    }
  } catch { /* malformed remembered values are ignored, active inputs rule */ }
  return empty;
}

/** Global "Add expense" form (/expenses/new): group OR friends context.
 *  The form submits explicit participantIds (the split participants); the
 *  "include payer in the split" toggle is just one of those checkboxes. */
export async function addExpenseForm(formData: FormData) {
  const me = await requireUser();
  const context = String(formData.get("context") ?? "friends");
  const groupId = context === "group" ? String(formData.get("groupId") ?? "") || null : null;
  const paidById = String(formData.get("paidById") ?? me.id);
  const participantIds = [...new Set(formData.getAll("participantIds").map(String))];
  if (participantIds.length === 0) {
    redirect(flashUrl("/expenses/new", "error", "pick_participant"));
  }
  const currency = parseCurrencyForm(formData.get("currency"), "/expenses/new");
  const splitMode = (String(formData.get("mode") ?? "equal") as CompositionMode);
  // #360: the new form always sends composition=1 with charges and the
  // remembered inputs for every mode. A legacy submit (useItemSplit
  // only, no composition marker) keeps the old equal-remainder math
  // and its items_exceed_total error exactly.
  const composition = String(formData.get("composition") ?? "") === "1";
  const remembered = parseRememberedValues(formData, participantIds);
  const splitValues: Record<string, number> = {};
  for (const pid of participantIds) {
    if (splitMode === "exact") {
      try {
        splitValues[pid] = parseExactMinor(formData.get(`exact_${pid}`), currency);
      } catch {
        splitValues[pid] = remembered.exact[pid] ?? 0;
        if (!composition) redirect(flashUrl("/expenses/new", "error", "expense_invalid"));
      }
    }
    else if (splitMode === "percentage") splitValues[pid] = parseInt(String(formData.get(`pct_${pid}`) ?? ""), 10) || remembered.percentage[pid] || 0;
    else if (splitMode === "shares") {
      const raw = formData.get(`share_${pid}`);
      splitValues[pid] = raw === null || String(raw) === "" ? (remembered.shares[pid] ?? 1) : parseInt(String(raw), 10) || 0;
    }
  }
  const charges = composition ? parseChargesForm(formData.get("charges"), participantIds) : [];
  // Scanned line items (reviewed/edited in the form) with per-item
  // assignments. Assignments are filtered to the split participants;
  // an empty assignment means everyone shares the item.
  const scannedItems = parseScannedItems(formData.get("scannedItems"), participantIds);
  const useItemSplit = !composition && String(formData.get("useItemSplit") ?? "") === "1" && scannedItems.length > 0;
  const amountInCents = parseAmountForm(formData.get("amount"), currency, "/expenses/new");
  let itemSplits: { userId: string; amountOwedInCents: number }[] | undefined;
  if (useItemSplit) {
    try {
      itemSplits = itemizedSplits(amountInCents, scannedItems, participantIds);
    } catch {
      redirect(flashUrl("/expenses/new", "error", "items_exceed_total"));
    }
  }
  const description = String(formData.get("description") ?? "");
  const category = String(formData.get("category") ?? "General") || "General";
  const notes = String(formData.get("notes") ?? "").trim() || null;
  const dateRaw = String(formData.get("date") ?? "").trim() || null;
  // The receipt photo is part of the payload identity (#347): the same
  // key with a different photo is a conflict, and a replay never
  // re-uploads (no duplicate receipt row, no double quota charge).
  const receiptFile = formData.get("receipt");
  const receiptData = receiptFile instanceof File && receiptFile.size > 0
    ? Buffer.from(await receiptFile.arrayBuffer())
    : null;
  // #360: the signed slip rides along as a second photo with its role;
  // both hashes + roles are part of the idempotency payload identity.
  const slipFile = formData.get("slipReceipt");
  const slipData = slipFile instanceof File && slipFile.size > 0
    ? Buffer.from(await slipFile.arrayBuffer())
    : null;
  const receiptFiles: ReceiptFileInput[] = [];
  if (receiptData && receiptFile instanceof File) {
    receiptFiles.push({
      fileName: receiptFile.name, data: receiptData, mimeType: receiptFile.type,
      role: parseReceiptRole(formData.get("receiptRole") ?? (scannedItems.length > 0 ? "itemized" : "other")),
    });
  }
  if (slipData && slipFile instanceof File) {
    receiptFiles.push({
      fileName: slipFile.name, data: slipData, mimeType: slipFile.type, role: "signed_slip",
    });
  }
  const claim = claimFromForm(formData, expenseClaimPayload({
    groupId,
    description,
    amountInCents,
    currency,
    paidById,
    category,
    date: dateRaw,
    notes,
    mode: useItemSplit ? "items" : splitMode,
    participants: participantIds.map((userId) => ({
      userId,
      value: useItemSplit || splitMode === "equal" || splitMode === "items" ? null : (splitValues[userId] ?? null),
    })),
    items: scannedItems,
    receiptHash: receiptData ? createHash("sha256").update(receiptData).digest("hex") : null,
    charges: composition ? charges : undefined,
    receipts: receiptFiles.map((f) => ({
      hash: createHash("sha256").update(f.data).digest("hex"),
      role: f.role,
    })),
  }), "/expenses/new");
  let expense;
  let replayed = false;
  try {
    ({ expense, replayed } = await createExpense(me.id, {
      groupId,
      description,
      amountInCents,
      currency,
      paidById,
      category,
      date: parseDate(formData.get("date")),
      notes,
      participantIds,
      splitMode,
      splitValues,
      shareWeights: remembered.shares,
      charges,
      composition,
      itemSplits,
      scannedItems,
      claim,
    }));
  } catch (e) {
    if (e instanceof FormValidationError) {
      redirect(flashUrl("/expenses/new", "error", e.code));
    }
    throw e;
  }
  // Scan-first flow: the captured photo rides along with the create.
  // The photo attaches through the same payer-only, quota-capped
  // upload path as the receipt page; if it can't attach (someone else
  // paid, quota, bad file) the expense still stands and we say so.
  // A replayed submit skips this entirely — the winner already
  // attached it (or already reported that it couldn't).
  let notice: FlashCode | null = null;
  if (!replayed && receiptFiles.length > 0) {
    try {
      const fresh = await prisma.expense.findUnique({ where: { id: expense.id } });
      if (!fresh) throw new Error("expense not found");
      await attachReceipts(me, fresh, receiptFiles);
    } catch {
      notice = "receipt_attach_failed";
    }
  }
  if (scannedItems.length > 0 && !notice) notice = "scan_items_saved";
  // #345: a solo self-paid expense moves no balance, so landing on the
  // dashboard with no notice looked like it vanished. Name the save;
  // receipt/scan notices above keep precedence.
  if (!notice && !expense.groupId && participantIds.length === 1 && participantIds[0] === me.id && paidById === me.id) {
    notice = "solo_expense_saved";
  }
  revalidatePath("/dashboard");
  if (expense.groupId) redirect(notice ? flashUrl(`/groups/${expense.groupId}?tab=expenses`, "notice", notice) : `/groups/${expense.groupId}?tab=expenses`);
  redirect(notice ? flashUrl("/dashboard", "notice", notice) : "/dashboard");
}

/** Group page "Add expense" form — keeps equal/exact/percentage modes.
 *  Shares createExpense with the global form (#347), so membership,
 *  block, split, activity, notification, and idempotency rules can
 *  never drift between the two entry points. */
export async function addGroupExpenseForm(formData: FormData) {
  const me = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const backPath = `/groups/${groupId}?tab=expenses`;
  const participantIds = [...new Set(formData.getAll("participantIds").map(String))];
  const paidById = String(formData.get("paidById") ?? me.id);
  const mode = (String(formData.get("mode") ?? "equal") as CompositionMode);
  const currency = parseCurrencyForm(formData.get("currency"), backPath);
  const amountInCents = parseAmountForm(formData.get("amount"), currency, backPath);
  // #360 group parity: same composition payload as the global form —
  // items, charges, remembered mode inputs, both receipt photos.
  const composition = String(formData.get("composition") ?? "") === "1";
  const remembered = parseRememberedValues(formData, participantIds);
  const splitValues: Record<string, number> = {};
  for (const userId of participantIds) {
    if (mode === "exact") {
      try {
        splitValues[userId] = parseExactMinor(formData.get(`exact_${userId}`), currency);
      } catch {
        splitValues[userId] = remembered.exact[userId] ?? 0;
        if (!composition) redirect(flashUrl(backPath, "error", "expense_invalid"));
      }
    }
    else if (mode === "percentage") splitValues[userId] = parseInt(String(formData.get(`pct_${userId}`) ?? ""), 10) || remembered.percentage[userId] || 0;
    else if (mode === "shares") {
      const raw = formData.get(`share_${userId}`);
      splitValues[userId] = raw === null || String(raw) === "" ? (remembered.shares[userId] ?? 1) : parseInt(String(raw), 10) || 0;
    }
  }
  const scannedItems = composition ? parseScannedItems(formData.get("scannedItems"), participantIds) : [];
  const charges = composition ? parseChargesForm(formData.get("charges"), participantIds) : [];
  const groupReceiptFiles: ReceiptFileInput[] = [];
  for (const [field, role] of [["receipt", parseReceiptRole(formData.get("receiptRole") ?? "itemized")], ["slipReceipt", "signed_slip"]] as const) {
    const file = formData.get(field);
    if (file instanceof File && file.size > 0) {
      groupReceiptFiles.push({
        fileName: file.name, data: Buffer.from(await file.arrayBuffer()), mimeType: file.type, role,
      });
    }
  }
  const description = String(formData.get("description") ?? "");
  const category = String(formData.get("category") ?? "General") || "General";
  const claim = claimFromForm(formData, expenseClaimPayload({
    groupId,
    description,
    amountInCents,
    currency,
    paidById,
    category,
    date: null,
    notes: null,
    mode,
    participants: participantIds.map((userId) => ({
      userId,
      value: mode === "equal" || mode === "items" ? null : (splitValues[userId] ?? null),
    })),
    items: scannedItems,
    receiptHash: groupReceiptFiles[0]
      ? createHash("sha256").update(groupReceiptFiles[0].data).digest("hex")
      : null,
    charges: composition ? charges : undefined,
    receipts: groupReceiptFiles.map((f) => ({
      hash: createHash("sha256").update(f.data).digest("hex"),
      role: f.role,
    })),
  }), backPath);
  if (participantIds.length === 0) {
    redirect(flashUrl(backPath, "error", "expense_invalid"));
  }
  let created;
  try {
    created = await createExpense(me.id, {
      groupId,
      description,
      amountInCents,
      currency,
      paidById,
      category,
      notes: null,
      participantIds,
      splitMode: mode,
      splitValues,
      shareWeights: remembered.shares,
      charges,
      composition,
      scannedItems,
      claim,
    });
  } catch (e) {
    if (e instanceof FormValidationError) {
      redirect(flashUrl(backPath, "error", e.code));
    }
    throw e;
  }
  if (!created.replayed && groupReceiptFiles.length > 0) {
    try {
      const fresh = await prisma.expense.findUnique({ where: { id: created.expense.id } });
      if (fresh) await attachReceipts(me, fresh, groupReceiptFiles);
    } catch { /* expense stands; photo can be added on the receipt page */ }
  }
  revalidatePath(`/groups/${groupId}`);
  redirect(backPath);
}

/** Delete an expense (#352): user-facing delete, soft delete inside.
 *  The row/splits survive with voidedAt set so payer/deleter can
 *  restore and balances can be audited, but the expense disappears
 *  from normal lists/search and stops counting. Receipt FILE is
 *  removed; an activity entry records the deletion for participants. */
/** Edit an expense. Composition and money changes are payer-only
 *  (#360 verifier D1: the payer is the creator-equivalent; other
 *  participants view the breakdown and may fix metadata only).
 *  Group expenses used to be completely
 *  read-only in the UI (no edit path existed at all); this is the single
 *  edit path for group and friend expenses alike.
 *
 *  Rules:
 *  - A voided expense cannot be edited (restore it first).
 *  - People already on the expense are always allowed; NEW participants
 *    must be current group members (group expenses) or the editor's
 *    accepted friends (friend expenses), and the payer must be one of the
 *    allowed people.
 *  - An expense WITH receipt items is metadata-only here: its amounts and
 *    splits belong to the itemization on the receipt page, and an edit
 *    must never silently rewrite splits behind the items' back. */
export async function editExpenseForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("a deleted expense cannot be edited — restore it first");
  const description = requireString(formData.get("description"), MAX_DESCRIPTION_LEN, "description");
  const category = capString(formData.get("category") || "General", MAX_CATEGORY_LEN, "category") || "General";
  const date = parseDate(formData.get("date"));
  const notes = String(formData.get("notes") ?? "").trim() || null;
  // #360: one edit surface for composition and split mode. The new
  // form sends composition=1 with items, charges, mode, base version
  // and an idempotency key. Only the payer may recompose; participants
  // are view-only for money. Balances change only through the
  // recompose transaction, and everyone involved is notified.
  if (String(formData.get("composition") ?? "") === "1") {
    if (expense.paidById !== me.id) {
      redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "expense_payer_only"));
    }
    const currency = parseCurrencyForm(formData.get("currency"), `/expenses/${expenseId}/edit`);
    const amountInCents = parseAmountForm(formData.get("amount"), currency, `/expenses/${expenseId}/edit`);
    const paidById = String(formData.get("paidById") ?? expense.paidById);
    const allowed = new Set<string>([me.id, expense.paidById, ...expense.splits.map((x) => x.userId)]);
    if (expense.groupId) {
      const members = await prisma.groupMember.findMany({ where: { groupId: expense.groupId, status: "MEMBER" } });
      if (!members.some((m) => m.userId === me.id)) throw new Error("you are not a member of this group");
      for (const m of members) allowed.add(m.userId);
    } else {
      const rows = await prisma.friendship.findMany({
        where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
        select: { userAId: true, userBId: true },
      });
      for (const r of rows) allowed.add(r.userAId === me.id ? r.userBId : r.userAId);
    }
    if (!allowed.has(paidById)) throw new Error("payer must be part of this expense");
    const participantIds = [...new Set(formData.getAll("participantIds").map(String))].filter((id) => allowed.has(id));
    if (participantIds.length === 0) {
      redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "pick_participant"));
    }
    const mode = String(formData.get("mode") ?? "equal") as CompositionMode;
    const remembered = parseRememberedValues(formData, participantIds);
    const values: Record<string, number> = {};
    for (const pid of participantIds) {
      if (mode === "exact") {
        try { values[pid] = parseExactMinor(formData.get(`exact_${pid}`), currency); }
        catch { values[pid] = remembered.exact[pid] ?? 0; }
      } else if (mode === "percentage") {
        values[pid] = parseInt(String(formData.get(`pct_${pid}`) ?? ""), 10) || remembered.percentage[pid] || 0;
      } else if (mode === "shares") {
        const raw = formData.get(`share_${pid}`);
        values[pid] = raw === null || String(raw) === "" ? (remembered.shares[pid] ?? 1) : parseInt(String(raw), 10) || 0;
      }
    }
    const items = parseScannedItems(formData.get("scannedItems"), participantIds);
    const charges = parseChargesForm(formData.get("charges"), participantIds);
    const baseVersionRaw = parseInt(String(formData.get("baseVersion") ?? ""), 10);
    const baseVersion = Number.isInteger(baseVersionRaw) ? baseVersionRaw : null;
    const claim = claimFromForm(formData, {
      kind: "expense_edit", expenseId, baseVersion, description, category,
      date: date.toISOString().slice(0, 10), notes, currency, amountInCents,
      paidById, mode, participantIds, values, items, charges,
    }, `/expenses/${expenseId}/edit`);
    const replay = await replayFromForm(me.id, "expense", claim, `/expenses/${expenseId}/edit`);
    if (!replay) {
      try {
        await recomposeExpense(expense, {
          totalInCents: amountInCents,
          mode,
          participantIds,
          values,
          shareWeights: remembered.shares,
          items,
          charges,
          baseVersion,
          metadata: { description, category, date, notes, currency, paidById },
          activityType: "expense_edited",
          activityMessage: `Expense "${description}" edited`,
          claim,
          actorId: me.id,
        });
      } catch (e) {
        if (e instanceof VersionConflictError) {
          redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "expense_version_conflict"));
        }
        if (e instanceof Error && /must|required|negative|zero|sum/.test(e.message)) {
          redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "expense_invalid"));
        }
        throw e;
      }
      await notify({
        kind: "expense_changed",
        to: [...expensePeople(expense), paidById, ...participantIds],
        actorId: me.id, groupId: expense.groupId, subjectId: expenseId,
      });
    }
    revalidatePath("/dashboard");
    redirect(expense.groupId ? `/groups/${expense.groupId}?tab=expenses` : "/dashboard");
  }
  const itemCount = await prisma.expenseItem.count({ where: { expenseId } });
  // Whoever was on it before or is on it now hears about the change.
  const involved = expensePeople(expense);
  // #347: an edit already updates one row, so a duplicate submit can
  // never create a second expense — but it used to write a second
  // "edited" activity line and re-notify everyone. A submit that
  // changes nothing (the retry of one that already landed) is now a
  // quiet success: no write, no activity, no notification.
  let changed = description !== expense.description
    || category !== expense.category
    || notes !== expense.notes
    || date.toISOString().slice(0, 10) !== expense.date.toISOString().slice(0, 10);

  if (itemCount > 0) {
    if (changed) {
      await prisma.expense.update({ where: { id: expenseId }, data: { description, category, date, notes } });
    }
  } else {
    const currency = parseCurrencyForm(formData.get("currency"), `/expenses/${expenseId}/edit`);
    const amountInCents = parseAmountForm(formData.get("amount"), currency, `/expenses/${expenseId}/edit`);
    const paidById = String(formData.get("paidById") ?? expense.paidById);
    const allowed = new Set<string>([me.id, expense.paidById, ...expense.splits.map((s) => s.userId)]);
    if (expense.groupId) {
      const members = await prisma.groupMember.findMany({ where: { groupId: expense.groupId, status: "MEMBER" } });
      if (!members.some((m) => m.userId === me.id)) throw new Error("you are not a member of this group");
      for (const m of members) allowed.add(m.userId);
    } else {
      const rows = await prisma.friendship.findMany({
        where: { status: { in: ["ACCEPTED", "PENDING"] }, OR: [{ userAId: me.id }, { userBId: me.id }] },
        select: { userAId: true, userBId: true },
      });
      for (const r of rows) allowed.add(r.userAId === me.id ? r.userBId : r.userAId);
    }
    if (!allowed.has(paidById)) throw new Error("payer must be part of this expense");
    const participantIds = [...new Set(formData.getAll("participantIds").map(String))].filter((id) => allowed.has(id));
    if (participantIds.length === 0) {
      redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "pick_participant"));
    }
    const mode = String(formData.get("mode") ?? "equal") as "equal" | "exact" | "percentage" | "shares";
    let splits;
    try {
      const payload = mode === "exact"
        ? participantIds.map((userId) => ({ userId, amountOwedInCents: parseExactMinor(formData.get(`exact_${userId}`), currency) }))
        : mode === "percentage"
          ? participantIds.map((userId) => ({ userId, percentage: parseInt(String(formData.get(`pct_${userId}`) ?? "0"), 10) }))
          : mode === "shares"
            ? participantIds.map((userId) => ({ userId, shares: parseInt(String(formData.get(`share_${userId}`) ?? "1"), 10) || 1 }))
            : participantIds;
      splits = computeSplit(amountInCents, mode, payload);
    } catch {
      redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "expense_invalid"));
    }
    const oldSplits = new Map(expense.splits.map((s) => [s.userId, s.amountOwedInCents]));
    const moneyChanged = amountInCents !== expense.amountInCents
      || currency !== expense.currency
      || paidById !== expense.paidById
      || splits.length !== oldSplits.size
      || splits.some((s) => oldSplits.get(s.userId) !== s.amountOwedInCents);
    if (moneyChanged && expense.paidById !== me.id) {
      redirect(flashUrl(`/expenses/${expenseId}/edit`, "error", "expense_payer_only"));
    }
    changed = changed || moneyChanged;
    if (changed) {
      await prisma.$transaction([
        prisma.expense.update({
          where: { id: expenseId },
          data: { description, category, date, notes, amountInCents, currency, paidById },
        }),
        prisma.expenseSplit.deleteMany({ where: { expenseId } }),
        prisma.expenseSplit.createMany({
          data: splits.map((s) => ({ expenseId, userId: s.userId, amountOwedInCents: s.amountOwedInCents })),
        }),
      ]);
    }
    involved.push(paidById, ...splits.map((s) => s.userId));
  }
  if (changed) {
    await prisma.activity.create({
      data: { groupId: expense.groupId, userId: me.id, type: "expense_edited", subjectId: expense.paidById, message: `Expense "${description}" edited`, data: { description } },
    });
    await notify({ kind: "expense_changed", to: involved, actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  }
  revalidatePath("/dashboard");
  redirect(expense.groupId ? `/groups/${expense.groupId}?tab=expenses` : "/dashboard");
}

export async function deleteExpenseForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId); // payer or participant only
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense already deleted");
  // #360: every attachment goes (itemized + signed slip), with the
  // payer's quota credited for all of them.
  await removeAllReceipts(expense);
  await prisma.expense.update({
    where: { id: expenseId },
    data: { voidedAt: new Date(), voidedById: me.id, receiptId: null },
  });
  await prisma.activity.create({
    data: { groupId: expense.groupId, userId: me.id, type: "expense_voided", subjectId: expense.paidById, message: `Expense "${expense.description}" deleted`, data: { description: expense.description, expenseId, participantIds: expensePeople(expense), amountInCents: expense.amountInCents, currency: expense.currency } },
  });
  await notify({ kind: "expense_deleted", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  revalidatePath("/dashboard");
  redirect(flashUrl(expense.groupId ? `/groups/${expense.groupId}?tab=expenses` : "/dashboard", "notice", "expense_deleted"));
}

/** Restore a deleted expense: payer or deleter can undo; it counts
 *  and reappears again. Receipt file does not come back. */
export async function restoreExpenseForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (!expense.voidedAt) throw new Error("expense is not deleted");
  if (expense.paidById !== me.id && expense.voidedById !== me.id) throw new Error("only the payer or the person who deleted it can restore a deleted expense");
  await prisma.expense.update({
    where: { id: expenseId },
    data: { voidedAt: null, voidedById: null },
  });
  await prisma.activity.create({
    data: { groupId: expense.groupId, userId: me.id, type: "expense_restored", subjectId: expense.paidById, message: `Expense "${expense.description}" restored`, data: { description: expense.description, expenseId, participantIds: expensePeople(expense), amountInCents: expense.amountInCents, currency: expense.currency } },
  });
  await notify({ kind: "expense_restored", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  revalidatePath("/dashboard");
  redirect(flashUrl(expense.groupId ? `/groups/${expense.groupId}?tab=expenses` : "/dashboard", "notice", "expense_restored"));
}

export async function addItemForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) throw new Error("only the payer can change receipt items");
  const amountInCents = parseExactMinor(formData.get("amount"), expense.currency);
  const participantIds = new Set([expense.paidById, ...expense.splits.map((s) => s.userId)]);
  // Itemization v2: an item may be shared by a SUBSET of participants
  // (checkboxes named assignedToUserIds). None checked = everyone shares
  // it. The legacy single-select (assignedToUserId) still works.
  const multi = formData.getAll("assignedToUserIds").map(String).filter((uid) => participantIds.has(uid));
  const legacy = String(formData.get("assignedToUserId") ?? "");
  const assignedToUserIds = [...new Set(multi.length > 0 ? multi : legacy && participantIds.has(legacy) ? [legacy] : [])];
  await prisma.expenseItem.create({
    data: {
      expenseId,
      description: requireString(formData.get("description"), MAX_DESCRIPTION_LEN, "item description"),
      amountInCents,
      assignedToUserIds,
      assignedToUserId: assignedToUserIds.length === 1 ? assignedToUserIds[0] : null,
    },
  });
  revalidatePath(`/receipts/${expenseId}`);
  redirect(`/receipts/${expenseId}`);
}

export async function deleteItemForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const itemId = String(formData.get("itemId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) throw new Error("only the payer can change receipt items");
  await prisma.expenseItem.deleteMany({ where: { id: itemId, expenseId } });
  revalidatePath(`/receipts/${expenseId}`);
  redirect(`/receipts/${expenseId}`);
}

/**
 * Itemization v2: make the receipt items DRIVE the expense's splits.
 * Payer only (the receipt is the payer's evidence, R5). Each item splits
 * among its assignees (everyone when unassigned); the un-itemized rest
 * (tax, tip, extras) splits equally among all participants. Replaces the
 * split rows in one transaction and records the change in activity.
 */
export async function applyItemizationForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) throw new Error("only the payer can apply itemization");
  if (expense.items.length === 0) throw new Error("no items to apply");
  const participantIds = [expense.paidById, ...expense.splits.map((s) => s.userId).filter((uid) => uid !== expense.paidById)];
  const items = expense.items.map((it) => ({
    description: it.description,
    amountInCents: it.amountInCents,
    assignedToUserIds: it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
  }));
  // #360: with charge lines present, applying itemization recomposes
  // proportionally to what each person ordered. A legacy expense with
  // no charges keeps the old equal-remainder balances exactly (the
  // remainder becomes its explicit legacy charge). A modest gap is
  // explicit unaccounted difference; anything that would push a
  // person below zero is refused and changes nothing.
  const existingCharges = expense.charges.map((c) => ({
    kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
    allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
    source: c.source as ChargeInput["source"],
  }));
  try {
    if (existingCharges.length > 0) {
      await recomposeExpense(expense, {
        totalInCents: expense.amountInCents, mode: "items", participantIds,
        items, charges: existingCharges,
        activityType: "expense_itemized",
        activityMessage: `Itemized split applied to "${expense.description}"`,
        actorId: me.id,
      });
    } else {
      const legacy = legacyItemizedBreakdown(expense.amountInCents, items, participantIds);
      if (legacy.splits.some((share) => share.amountOwedInCents < 0)) {
        throw new Error("items total exceeds the expense total");
      }
      await prisma.$transaction(async (tx) => {
        await tx.expense.update({
          where: { id: expenseId },
          data: { splitMode: "items", version: { increment: 1 } },
        });
        await tx.expenseSplit.deleteMany({ where: { expenseId } });
        await tx.expenseSplit.createMany({ data: splitRows(expenseId, legacy) });
        if (legacy.charges.length > 0) {
          await tx.expenseCharge.createMany({ data: chargeRows(expenseId, legacy) });
        }
        await tx.activity.create({
          data: { groupId: expense.groupId, userId: me.id, type: "expense_itemized", subjectId: expense.paidById, message: `Itemized split applied to "${expense.description}"`, data: { description: expense.description } },
        });
      });
    }
  } catch (e) {
    if (e instanceof Error && /exceed|negative/.test(e.message)) {
      redirect(flashUrl(`/receipts/${expenseId}`, "error", "items_exceed_total"));
    }
    throw e;
  }
  await notify({ kind: "expense_changed", to: expensePeople(expense), actorId: me.id, groupId: expense.groupId, subjectId: expenseId });
  revalidatePath("/dashboard");
  redirect(flashUrl(`/receipts/${expenseId}`, "notice", "itemization_applied"));
}

/** Form wrapper around uploadReceipt for the receipt page's file input
 *  (server actions can't take a Buffer from the browser; FormData can). */
export async function uploadReceiptForm(formData: FormData) {
  const expenseId = String(formData.get("expenseId") ?? "");
  const file = formData.get("receipt");
  if (!(file instanceof File) || file.size === 0) {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "receipt_missing"));
  }
  const data = Buffer.from(await (file as File).arrayBuffer());
  try {
    // #360: role says which photo this is; replacing one role leaves
    // the other attachments untouched.
    await uploadReceipt(expenseId, (file as File).name, data, (file as File).type, parseReceiptRole(formData.get("role")));
  } catch {
    // A storage-backend rejection (or payer/quota/validation failure) must
    // land back on the receipt page with a readable error, never an
    // uncaught server-error page.
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "receipt_upload_failed"));
  }
  revalidatePath(`/receipts/${expenseId}`);
  redirect(flashUrl(`/receipts/${expenseId}`, "notice", "receipt_uploaded"));
}

/**
 * Bulk-add items produced by the in-browser receipt scan (OCR). The scan
 * runs entirely on the user's device (Tesseract WASM); only the reviewed
 * text lines reach the server, as ordinary unassigned items. The user
 * reviews and edits every line in the scanner UI before submitting —
 * nothing OCR reads is saved unreviewed.
 */
export async function addOcrItemsForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) throw new Error("only the payer can change receipt items");
  const descs = formData.getAll("itemDesc").map(String);
  const amounts = formData.getAll("itemAmount").map(String);
  const included = new Set(formData.getAll("includeIdx").map(String));
  const rows: { expenseId: string; description: string; amountInCents: number; assignedToUserIds: string[] }[] = [];
  for (let i = 0; i < Math.min(descs.length, amounts.length, 60); i++) {
    if (!included.has(String(i))) continue;
    const description = descs[i].trim().slice(0, 200);
    const amountInCents = tryParseAmountCents(amounts[i], expense.currency) ?? 0;
    if (description.length < 2 || amountInCents <= 0) continue;
    rows.push({ expenseId, description, amountInCents, assignedToUserIds: [] });
  }
  if (rows.length === 0) {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "ocr_no_items"));
  }
  // #360: the scan's tax/tip/fee/discount lines land as composition
  // charges too. Real charges already saved win (never duplicate);
  // a lone legacy equal-remainder charge is replaced, since the scan
  // now explains that remainder properly. Balances only move when
  // the itemization is applied.
  const participantIds = [expense.paidById, ...expense.splits.map((sp) => sp.userId).filter((uid) => uid !== expense.paidById)];
  const scannedCharges = parseChargesForm(formData.get("charges"), participantIds)
    .filter((c) => c.kind !== "unaccounted");
  const onlyLegacy = expense.charges.length > 0 &&
    expense.charges.every((c) => c.kind === "unaccounted" && c.source === "legacy");
  await prisma.$transaction(async (tx) => {
    await tx.expenseItem.createMany({ data: rows });
    if (scannedCharges.length > 0 && (expense.charges.length === 0 || onlyLegacy)) {
      if (onlyLegacy) await tx.expenseCharge.deleteMany({ where: { expenseId } });
      await tx.expenseCharge.createMany({
        data: scannedCharges.map((c, i) => ({
          expenseId, kind: c.kind, label: c.label, amountInCents: c.amountInCents,
          allocation: c.allocation, selectedUserIds: c.selectedUserIds, source: c.source, sortOrder: i,
        })),
      });
    }
  });
  revalidatePath(`/receipts/${expenseId}`);
  redirect(flashUrl(`/receipts/${expenseId}`, "notice", "ocr_items_added"));
}

/** Upload a receipt at full resolution via the StorageProvider; enforces the
 *  per-user quota. Identity = session user; expense must be one of mine.
 *  Type is verified against the file's magic bytes (F7), storage is private,
 *  quota updates are atomic increments, and replacing a receipt deletes the
 *  old file and credits its bytes back. */
export async function uploadReceipt(
  expenseId: string,
  fileName: string,
  data: Buffer,
  mimeType?: string,
  role: "itemized" | "signed_slip" | "other" = "other",
) {
  const me = await requireUser();
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  // R5: payer only, never on a voided expense (enforced in
  // attachReceipts). Replacing this role's photo deletes only that
  // role's old file and credits its bytes back; the other attachment
  // (e.g. the signed slip) is untouched.
  const [receipt] = await attachReceipts(
    me, expense,
    [{ fileName, data, mimeType, role }],
    { replaceRole: role },
  );
  await ocrReceipt(receipt?.filePath ?? ""); // stub: returns [] for manual itemization
  return receipt;
}

/** Add tip after save (#360): the owner scenario's second half. The
 *  tip becomes (or grows) a tip charge, the final total rises by the
 *  same amount, splits recompose by the expense's basis, and
 *  participants are notified — even when settlements already exist
 *  (the receipt page shows the per-person delta before confirming).
 *  Idempotency key + base version make a retry incapable of
 *  double-tipping. Payer only. If a tip already exists, the payer
 *  must explicitly choose additional tip or replacement; a bare
 *  submit changes nothing. */
export async function addTipForm(formData: FormData) {
  const me = await requireUser();
  const expenseId = String(formData.get("expenseId") ?? "");
  const expense = await getMyExpense(me.id, expenseId);
  if (!expense) throw new Error("expense not found");
  if (expense.voidedAt) throw new Error("expense is deleted");
  if (expense.paidById !== me.id) {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "expense_payer_only"));
  }
  const tipInCents = parseExactMinor(formData.get("tipAmount"), expense.currency);
  if (tipInCents <= 0) {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "amount_invalid"));
  }
  const participantIds = expense.splits.map((x) => x.userId);
  const mode = (expense.splitMode as CompositionMode | null)
    ?? (expense.items.length > 0 ? "items" : "equal");
  const items = expense.items.map((it) => ({
    description: it.description,
    amountInCents: it.amountInCents,
    assignedToUserIds: it.assignedToUserIds.length > 0 ? it.assignedToUserIds : it.assignedToUserId ? [it.assignedToUserId] : [],
  }));
  let charges: ChargeInput[] = expense.charges.map((c) => ({
    kind: c.kind as ChargeInput["kind"], label: c.label, amountInCents: c.amountInCents,
    allocation: c.allocation as ChargeInput["allocation"], selectedUserIds: c.selectedUserIds,
    source: c.source as ChargeInput["source"],
  }));
  // A legacy itemized expense has no charge rows yet: materialize its
  // equal remainder first so adding tip never rewrites history.
  if (charges.length === 0 && items.length > 0) {
    const remainder = expense.amountInCents - items.reduce((a, it) => a + it.amountInCents, 0);
    if (remainder !== 0) {
      charges.push({
        kind: "unaccounted", label: "Tax, tip and extras", amountInCents: remainder,
        allocation: "equal", source: "legacy",
      });
    }
  }
  const existingTipCents = charges
    .filter((c) => c.kind === "tip")
    .reduce((sum, c) => sum + c.amountInCents, 0);
  const rawTipAction = String(formData.get("tipAction") ?? "");
  if (existingTipCents > 0 && rawTipAction !== "additional" && rawTipAction !== "replace") {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "tip_already_present"));
  }
  const tipAction = rawTipAction === "replace" ? "replace" : "additional";
  const deltaInCents = tipAction === "replace" && existingTipCents > 0
    ? tipInCents - existingTipCents
    : tipInCents;
  const newTotalInCents = expense.amountInCents + deltaInCents;
  if (deltaInCents === 0 || newTotalInCents <= 0) {
    redirect(flashUrl(`/receipts/${expenseId}`, "error", "amount_invalid"));
  }
  const firstTip = charges.find((c) => c.kind === "tip");
  charges = [
    ...charges.filter((c) => c.kind !== "tip"),
    {
      kind: "tip", label: "Tip",
      amountInCents: tipAction === "replace" ? tipInCents : existingTipCents + tipInCents,
      allocation: firstTip?.allocation ?? "inherit",
      selectedUserIds: firstTip?.selectedUserIds,
      source: "manual",
    },
  ];
  // Basis inputs: the remembered split values when present. Legacy
  // expenses have none, so derive them from current owed amounts
  // (shares weights = owed, percentages = owed share of 100, exact =
  // recomposed shares pinned as the new exact amounts).
  const stored = (expense.splitValues ?? null) as Record<string, number> | null;
  let values: Record<string, number> = {};
  if (stored && participantIds.every((id) => Number.isInteger(stored[id]))) {
    values = Object.fromEntries(participantIds.map((id) => [id, stored[id]]));
    if (mode === "exact") {
      // Exact amounts were authoritative for the old total; the new
      // exact amounts are the recomposed shares (tip follows the
      // exact proportion), pinned so the breakdown stays truthful.
      values = Object.fromEntries(
        composeSplit({
          totalInCents: newTotalInCents,
          mode: "shares", participantIds, values, items, charges,
        }).splits.map((x) => [x.userId, x.amountOwedInCents]),
      );
    }
  } else if (mode === "shares") {
    values = Object.fromEntries(expense.splits.map((x) => [x.userId, Math.max(x.amountOwedInCents, 0)]));
    if (participantIds.every((id) => values[id] === 0)) {
      values = Object.fromEntries(participantIds.map((id) => [id, 1]));
    }
  } else if (mode === "percentage") {
    const owed = expense.splits.map((x) => Math.max(x.amountOwedInCents, 0));
    const total = owed.reduce((a, v) => a + v, 0) || 1;
    const pct = owed.map((v) => Math.floor((v * 100) / total));
    let rest = 100 - pct.reduce((a, v) => a + v, 0);
    for (let i = 0; rest > 0; i = (i + 1) % pct.length) { pct[i] += 1; rest -= 1; }
    values = Object.fromEntries(participantIds.map((id, i) => [id, pct[i]]));
  } else if (mode === "exact") {
    const owed = Object.fromEntries(expense.splits.map((x) => [x.userId, Math.max(x.amountOwedInCents, 0)]));
    values = Object.fromEntries(
      composeSplit({
        totalInCents: newTotalInCents,
        mode: "shares", participantIds, values: owed, items, charges,
      }).splits.map((x) => [x.userId, x.amountOwedInCents]),
    );
  }
  const baseVersionRaw = parseInt(String(formData.get("baseVersion") ?? ""), 10);
  const baseVersion = Number.isInteger(baseVersionRaw) ? baseVersionRaw : null;
  const claim = claimFromForm(formData, {
    kind: "expense_add_tip", expenseId, tipInCents, tipAction, baseVersion,
  }, `/receipts/${expenseId}`);
  const replay = await replayFromForm(me.id, "expense", claim, `/receipts/${expenseId}`);
  if (!replay) {
    try {
      await recomposeExpense(expense, {
        totalInCents: newTotalInCents,
        mode,
        participantIds,
        values,
        items,
        charges,
        baseVersion,
        activityType: "expense_tip_added",
        activityMessage: tipAction === "replace" && existingTipCents > 0
          ? `Tip replaced on "${expense.description}"`
          : `Tip added to "${expense.description}"`,
        claim,
        actorId: me.id,
      });
    } catch (e) {
      if (e instanceof VersionConflictError) {
        redirect(flashUrl(`/receipts/${expenseId}`, "error", "expense_version_conflict"));
      }
      throw e;
    }
    await notify({
      kind: "expense_changed", to: expensePeople(expense),
      actorId: me.id, groupId: expense.groupId, subjectId: expenseId,
    });
  }
  revalidatePath(`/receipts/${expenseId}`);
  revalidatePath("/dashboard");
  redirect(flashUrl(`/receipts/${expenseId}`, "notice", "tip_added"));
}

// --- Settlements -----------------------------------------------------------

/** R6: cap unconfirmed settlements per pair — without it, one person
 *  can flood the other with pending records (and the group feed with
 *  activity lines) that the victim must wade through. */
const MAX_PENDING_SETTLEMENTS_PER_PAIR = 10;
async function assertPendingSettlementCapacity(recorderId: string, a: string, b: string) {
  const n = await prisma.settlement.count({
    where: {
      recordedById: recorderId, status: "PENDING",
      OR: [{ fromUserId: a, toUserId: b }, { fromUserId: b, toUserId: a }],
    },
  });
  if (n >= MAX_PENDING_SETTLEMENTS_PER_PAIR) {
    throw new Error("too many unconfirmed settlements with this person — ask them to confirm or reject the existing ones first");
  }
}

/** The pay-in currency chosen on the settle form, quoted by the server;
 *  null when paying in the ledger currency or with the setting off. */
async function paidMetadata(
  me: { liveCurrencyConversion: boolean },
  formData: FormData,
  ledgerCurrency: string,
  legCents: number[],
) {
  const raw = String(formData.get("paidCurrency") ?? "");
  if (!me.liveCurrencyConversion || !raw || raw === ledgerCurrency) return null;
  return payInQuote(ledgerCurrency, parseCurrency(raw), legCents);
}

interface SettlementLegInput {
  fromUserId: string;
  toUserId: string;
  amountInCents: number;
  groupId: string | null;
  currency: string;
  paid: ReturnType<typeof paidColumns>;
}

/** Create settlement legs + their activity lines + the idempotency
 *  record in one transaction (#347). A concurrent duplicate loses on
 *  the record's unique constraint, rolls back whole, and replays the
 *  winner's ids. Notifications are the caller's job, winner only. */
async function recordSettlementsOnce(
  meId: string,
  claim: IdempotencyClaim | null,
  backPath: string,
  legs: SettlementLegInput[],
  activityMessage: string,
): Promise<{ ids: string[]; replayed: boolean }> {
  try {
    const ids = await prisma.$transaction(async (tx) => {
      const createdIds: string[] = [];
      for (const leg of legs) {
        const settlement = await tx.settlement.create({
          data: {
            fromUserId: leg.fromUserId, toUserId: leg.toUserId,
            amountInCents: leg.amountInCents, groupId: leg.groupId,
            currency: leg.currency, status: "PENDING", recordedById: meId,
            ...leg.paid,
          },
        });
        createdIds.push(settlement.id);
        await tx.activity.create({
          data: {
            groupId: leg.groupId, userId: meId, type: "settlement",
            subjectId: leg.toUserId, message: activityMessage,
            data: { fromUserId: leg.fromUserId, verb: "recorded" },
          },
        });
      }
      if (claim) {
        await tx.idempotencyRecord.create({
          data: {
            userId: meId, kind: "settlement", key: claim.key,
            payloadHash: claim.hash, resourceIds: createdIds,
          },
        });
      }
      return createdIds;
    });
    return { ids, replayed: false };
  } catch (e) {
    if (claim && isUniqueViolation(e)) {
      try {
        const record = await replayAfterRace(meId, "settlement", claim, e);
        return { ids: record.resourceIds, replayed: true };
      } catch (raceError) {
        if (raceError instanceof IdempotencyConflictError) {
          redirect(flashUrl(backPath, "error", "duplicate_submit_conflict"));
        }
        throw raceError;
      }
    }
    throw e;
  }
}

/** Record a settlement payment. Session user must be one of the two parties. */
export async function recordSettlementForm(formData: FormData) {
  const me = await requireUser();
  const fromUserId = String(formData.get("fromUserId") ?? "");
  const toUserId = String(formData.get("toUserId") ?? "");
  const groupId = String(formData.get("groupId") ?? "") || null;
  const back = safeBackPath(formData.get("back"));
  const currency = parseCurrencyForm(formData.get("currency"), back);
  const amountInCents = parseAmountForm(formData.get("amount"), currency, back);
  if (fromUserId === toUserId) throw new Error("cannot settle with yourself");
  if (fromUserId !== me.id && toUserId !== me.id) throw new Error("you are not a party to this settlement");
  const scopeParam = String(formData.get("scope") ?? "");
  // #347: replay before any state-dependent check (block, scope
  // allocation, pending cap) — a retry of a submit that already
  // landed is a success even if balances have since moved.
  const paidCurrencyRaw = String(formData.get("paidCurrency") ?? "").trim().toUpperCase();
  const claim = claimFromForm(formData, settlementClaimPayload({
    fromUserId,
    toUserId,
    amountInCents,
    currency,
    groupId: scopeParam ? null : groupId,
    scope: scopeParam || null,
    originScope: scopeParam ? String(formData.get("originScope") ?? "outside") : null,
    paidCurrency: paidCurrencyRaw && paidCurrencyRaw !== currency ? paidCurrencyRaw : null,
  }), back);
  const replayIds = await replayFromForm(me.id, "settlement", claim, back);
  if (replayIds) {
    revalidatePath("/dashboard");
    redirect(flashUrl(back, "notice", replayIds.length > 1 ? "settlements_recorded" : "settlement_recorded"));
  }
  // #331: no new settlement claim directly across a block, group or not.
  if (await isBlockedPair(fromUserId, toUserId)) {
    throw new Error("this settlement can't be recorded with the selected person");
  }
  if (scopeParam) {
    // Settlement scopes (#125): the client sends only the scope choice,
    // total amount and direction. Scopes and allocation are recomputed
    // here from the database — balances may have moved since page load,
    // and a tampered scope/group field must never become "everything".
    const otherId = fromUserId === me.id ? toUserId : fromUserId;
    if (!(await canSettleWith(me.id, otherId))) throw new Error("you can only settle up with someone you share expenses with");
    const { rows } = pairScopes(me.id, otherId, await loadPairLedger(me.id, otherId), currency);
    let legs: { groupId: string | null; amountCents: number }[];
    if (scopeParam === "everything") {
      const originParam = String(formData.get("originScope") ?? "outside");
      const originKey: ScopeKey = rows.some((row) => row.key === originParam)
        ? (originParam as ScopeKey)
        : "outside";
      legs = allocateScopes(rows, {
        amountCents: amountInCents,
        youPay: fromUserId === me.id,
        originKey,
      }).legs.map((leg) => ({ groupId: leg.groupId, amountCents: leg.amountCents }));
    } else {
      const row = rows.find((r) => r.key === scopeParam);
      if (!row) throw new Error("that settlement scope is not available");
      legs = [{ groupId: row.groupId, amountCents: amountInCents }];
    }
    const pendingCount = await prisma.settlement.count({
      where: {
        recordedById: me.id, status: "PENDING",
        OR: [{ fromUserId, toUserId }, { fromUserId: toUserId, toUserId: fromUserId }],
      },
    });
    if (pendingCount + legs.length > MAX_PENDING_SETTLEMENTS_PER_PAIR) {
      throw new Error("too many unconfirmed settlements with this person — ask them to confirm or reject the existing ones first");
    }
    // One PENDING row per scope, created together. Each is confirmed
    // separately by the counterparty (no batch schema); the settle
    // screen says so before recording.
    const paid = await paidMetadata(me, formData, currency, legs.map((l) => l.amountCents));
    const { ids: savedIds, replayed } = await recordSettlementsOnce(
      me.id,
      claim,
      back,
      legs.map((leg, i) => ({
        fromUserId, toUserId, amountInCents: leg.amountCents,
        groupId: leg.groupId, currency, paid: paidColumns(paid, i),
      })),
      "A settlement was recorded (pending confirmation)",
    );
    // One notification per leg, winner only — a replayed duplicate
    // must not re-notify (#347).
    if (!replayed) {
      await notify(
        ...legs.map((leg, i) => ({ kind: "payment_recorded" as const, to: [otherId], actorId: me.id, groupId: leg.groupId, subjectId: savedIds[i] })),
      );
    }
    revalidatePath("/dashboard");
    redirect(flashUrl(back, "notice", legs.length > 1 ? "settlements_recorded" : "settlement_recorded"));
  }
  if (groupId) {
    const members = await prisma.groupMember.findMany({ where: { groupId, status: "MEMBER" } });
    const ids = new Set(members.map((m) => m.userId));
    if (!ids.has(me.id) || !ids.has(fromUserId) || !ids.has(toUserId)) throw new Error("both parties must be group members");
  } else {
    // Friend-level settlement: the other party must be my friend or share a
    // group / expense history with me — strangers by guessed id are rejected.
    const otherId = fromUserId === me.id ? toUserId : fromUserId;
    if (!(await canSettleWith(me.id, otherId))) throw new Error("you can only settle up with someone you share expenses with");
  }
  await assertPendingSettlementCapacity(me.id, fromUserId, toUserId);
  // N3: a settlement starts PENDING and moves no balances until the OTHER
  // party confirms it — recording "you paid me" can no longer rewrite
  // someone else's ledger unilaterally.
  const ledgerCurrency = currency;
  const paid = await paidMetadata(me, formData, ledgerCurrency, [amountInCents]);
  const { ids: savedIds, replayed } = await recordSettlementsOnce(
    me.id,
    claim,
    back,
    [{ fromUserId, toUserId, amountInCents, groupId, currency: ledgerCurrency, paid: paidColumns(paid, 0) }],
    "A settlement was recorded (pending confirmation)",
  );
  if (!replayed) {
    await notify({ kind: "payment_recorded", to: [fromUserId, toUserId], actorId: me.id, groupId, subjectId: savedIds[0] });
  }
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_recorded"));
}

/** Load a settlement I am a party to, or throw. */
async function mySettlement(meId: string, settlementId: string) {
  const s = await prisma.settlement.findUnique({ where: { id: settlementId } });
  if (!s || (s.fromUserId !== meId && s.toUserId !== meId)) throw new Error("not your settlement");
  return s;
}

async function settlementActivity(s: { id: string; groupId: string | null; fromUserId: string; toUserId: string }, meId: string, verb: string) {
  // R1: ids + verb only — the feed renders the names at read time.
  await prisma.activity.create({
    data: { groupId: s.groupId, userId: meId, type: "settlement", subjectId: s.toUserId, message: "A settlement was updated", data: { fromUserId: s.fromUserId, verb } },
  });
}

/** Confirm a settlement the OTHER party recorded (N3). Only the
 *  counterparty can confirm — never the person who entered it. */
export async function confirmSettlementForm(formData: FormData) {
  const me = await requireUser();
  const back = safeBackPath(formData.get("back"));
  const s = await mySettlement(me.id, String(formData.get("settlementId") ?? ""));
  if (s.status !== "PENDING") throw new Error("settlement is not pending");
  if (s.recordedById === me.id) throw new Error("you cannot confirm your own settlement entry");
  // #332: conditional update — exactly one concurrent transition wins.
  const claimed = await prisma.settlement.updateMany({
    where: { id: s.id, status: "PENDING", recordedById: { not: me.id } },
    data: { status: "CONFIRMED" },
  });
  if (claimed.count !== 1) throw new Error("settlement is not pending");
  await settlementActivity(s, me.id, "confirmed");
  await notify({ kind: "payment_confirmed", to: [s.fromUserId, s.toUserId], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_confirmed"));
}

/** Reject a pending settlement recorded by the other party (N3). */
export async function rejectSettlementForm(formData: FormData) {
  const me = await requireUser();
  const back = safeBackPath(formData.get("back"));
  const s = await mySettlement(me.id, String(formData.get("settlementId") ?? ""));
  if (s.status !== "PENDING") throw new Error("settlement is not pending");
  if (s.recordedById === me.id) throw new Error("cancel your own entry instead of rejecting it");
  const claimed = await prisma.settlement.updateMany({
    where: { id: s.id, status: "PENDING", recordedById: { not: me.id } },
    data: { status: "VOIDED" },
  });
  if (claimed.count !== 1) throw new Error("settlement is not pending");
  await settlementActivity(s, me.id, "rejected");
  await notify({ kind: "payment_rejected", to: [s.fromUserId, s.toUserId], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_rejected"));
}

/** Void a settlement. A PENDING entry is cancelled by its recorder
 *  (N3). A CONFIRMED settlement is a fact both parties agreed to, so
 *  voiding it needs both parties too (R6): the first party's void
 *  becomes a REQUEST — the settlement keeps counting — and it only
 *  stops counting when the other party agrees (confirmVoidSettlement­
 *  Form). The row always stays as the audit trail. */
export async function voidSettlementForm(formData: FormData) {
  const me = await requireUser();
  const back = safeBackPath(formData.get("back"));
  const s = await mySettlement(me.id, String(formData.get("settlementId") ?? ""));
  if (s.status === "VOIDED") throw new Error("settlement already voided");
  if (s.status === "VOID_REQUESTED") throw new Error("a void is already awaiting the other party");
  if (s.status === "PENDING") {
    if (s.recordedById !== me.id) throw new Error("only the recorder can cancel a pending settlement — reject it instead");
    const claimed = await prisma.settlement.updateMany({
      where: { id: s.id, status: "PENDING", recordedById: me.id },
      data: { status: "VOIDED" },
    });
    if (claimed.count !== 1) throw new Error("settlement is not pending");
    await settlementActivity(s, me.id, "voided");
    revalidatePath("/dashboard");
    redirect(flashUrl(back, "notice", "settlement_voided"));
  }
  // CONFIRMED: record the request; balances do not change yet.
  const claimed = await prisma.settlement.updateMany({
    where: { id: s.id, status: "CONFIRMED" },
    data: { status: "VOID_REQUESTED", voidRequestedById: me.id },
  });
  if (claimed.count !== 1) throw new Error("settlement already voided");
  await settlementActivity(s, me.id, "void_requested");
  await notify({ kind: "payment_void_requested", to: [s.fromUserId, s.toUserId], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_void_requested"));
}

/** Agree to void a CONFIRMED settlement the other party asked to void
 *  (R6). Only the party who did NOT request it can agree. */
export async function confirmVoidSettlementForm(formData: FormData) {
  const me = await requireUser();
  const back = safeBackPath(formData.get("back"));
  const s = await mySettlement(me.id, String(formData.get("settlementId") ?? ""));
  if (s.status !== "VOID_REQUESTED") throw new Error("no void is pending for this settlement");
  if (s.voidRequestedById === me.id) throw new Error("you cannot agree to your own void request");
  const claimed = await prisma.settlement.updateMany({
    where: { id: s.id, status: "VOID_REQUESTED", voidRequestedById: { not: me.id } },
    data: { status: "VOIDED", voidRequestedById: null },
  });
  if (claimed.count !== 1) throw new Error("no void is pending for this settlement");
  await settlementActivity(s, me.id, "void_confirmed");
  await notify({ kind: "payment_void_agreed", to: [s.fromUserId, s.toUserId], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_voided"));
}

/** Decline a void request (or withdraw your own): the settlement goes
 *  back to CONFIRMED and keeps counting (R6). */
export async function rejectVoidSettlementForm(formData: FormData) {
  const me = await requireUser();
  const back = safeBackPath(formData.get("back"));
  const s = await mySettlement(me.id, String(formData.get("settlementId") ?? ""));
  if (s.status !== "VOID_REQUESTED") throw new Error("no void is pending for this settlement");
  const claimed = await prisma.settlement.updateMany({
    where: { id: s.id, status: "VOID_REQUESTED" },
    data: { status: "CONFIRMED", voidRequestedById: null },
  });
  if (claimed.count !== 1) throw new Error("no void is pending for this settlement");
  await settlementActivity(s, me.id, "void_rejected");
  // Withdrawing your own request is not news to the other party.
  if (s.voidRequestedById !== me.id) {
    await notify({ kind: "payment_void_declined", to: [s.voidRequestedById], actorId: me.id, groupId: s.groupId, subjectId: s.id });
  }
  revalidatePath("/dashboard");
  redirect(flashUrl(back, "notice", "settlement_void_declined"));
}

/** Friend-detail settle-up: direction is derived from the current net. */
export async function settleFriendForm(formData: FormData) {
  const me = await requireUser();
  const friendId = String(formData.get("friendId") ?? "");
  // #347: direction and (usually) amount derive from the current net,
  // so the payload identity is the friend plus the amount actually
  // supplied (null = "settle the whole net, whatever it was").
  const providedRaw = formData.get("amount");
  const claim = claimFromForm(formData, {
    kind: "settlement",
    via: "friend",
    friendId,
    amountCents: providedRaw ? parseAmountForm(providedRaw, "USD", `/friends/${friendId}`) : null,
  }, `/friends/${friendId}`);
  if (await replayFromForm(me.id, "settlement", claim, `/friends/${friendId}`)) {
    revalidatePath("/dashboard");
    redirect(flashUrl(`/friends/${friendId}`, "notice", "settlement_recorded"));
  }
  // Accepted friends can always settle. A pending friend can settle once
  // the pair shares an expense (the same gate as the friend page).
  if (!(await areFriends(me.id, friendId))) {
    const f = await findFriendship(me.id, friendId);
    const shared = f?.status === "PENDING" ? await prisma.expense.findFirst({
      where: { OR: [
        { paidById: me.id, splits: { some: { userId: friendId } } },
        { paidById: friendId, splits: { some: { userId: me.id } } },
      ] },
      select: { id: true },
    }) : null;
    if (!shared) throw new Error("not your friend");
  }
  const expenses = await prisma.expense.findMany({
    where: { OR: [
      { paidById: me.id, splits: { some: { userId: friendId } } },
      { paidById: friendId, splits: { some: { userId: me.id } } },
    ] },
    include: { splits: true },
  });
  const settlements = await prisma.settlement.findMany({
    where: { OR: [{ fromUserId: me.id, toUserId: friendId }, { fromUserId: friendId, toUserId: me.id }] },
  });
  const net = netBetween(me.id, friendId, expenses, settlements);
  const provided = formData.get("amount");
  const amountInCents = provided ? parseAmountForm(provided, "USD", `/friends/${friendId}`) : Math.abs(net);
  if (amountInCents <= 0) redirect(flashUrl(`/friends/${friendId}`, "notice", "already_settled"));
  const fromUserId = net > 0 ? friendId : me.id;
  const toUserId = net > 0 ? me.id : friendId;
  await assertPendingSettlementCapacity(me.id, fromUserId, toUserId);
  // N3: even the one-click settle-up starts PENDING — it counts only
  // once the other party confirms it actually happened.
  const { ids: savedIds, replayed } = await recordSettlementsOnce(
    me.id,
    claim,
    `/friends/${friendId}`,
    [{ fromUserId, toUserId, amountInCents, groupId: null, currency: "USD", paid: {} }],
    "Settlement recorded with a friend (pending confirmation)",
  );
  if (!replayed) {
    await notify({ kind: "payment_recorded", to: [friendId], actorId: me.id, subjectId: savedIds[0] });
  }
  revalidatePath("/dashboard");
  redirect(flashUrl(`/friends/${friendId}`, "notice", "settlement_recorded"));
}

// --- Pro / settings / export ------------------------------------------------

export async function grantTripPassForm(formData: FormData) {
  const me = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  if (!canGrantTripPass(me)) throw new Error("only Pro users can grant a Trip Pass");
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  if (!membership || membership.status !== "MEMBER") throw new Error("you are not a member of this group");
  await prisma.tripPass.create({ data: { grantedByUserId: me.id, groupId, expiresAt: tripPassExpiry(new Date()) } });
  await prisma.activity.create({ data: { groupId, userId: me.id, type: "trip_pass_granted", message: "Trip Pass granted (30 days of Pro for this group)", data: {} } });
  revalidatePath(`/groups/${groupId}`);
  redirect(`/groups/${groupId}?tab=activity`);
}

export async function setDefaultSplitForm(formData: FormData) {
  const me = await requireUser();
  const percentage = parseInt(String(formData.get("percentage") ?? ""), 10);
  const groupId = String(formData.get("groupId") ?? "") || null;
  const otherUserId = String(formData.get("otherUserId") ?? "") || null;
  // #169: one scope per default. Group+friend together used to store
  // both ids while the list rendered only the group — the friend half
  // silently vanished. Reject it with a literal flash instead.
  if (groupId && otherUserId) redirect(settingsFlashUrl("default-split", "error", "default_split_scope"));
  if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
    redirect(settingsFlashUrl("default-split", "error", "default_split_invalid"));
  }
  if (groupId) {
    const m = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
    if (!m || m.status !== "MEMBER") redirect(settingsFlashUrl("default-split", "error", "default_split_invalid"));
  }
  if (otherUserId && !(await areFriends(me.id, otherUserId))) {
    redirect(settingsFlashUrl("default-split", "error", "default_split_invalid"));
  }
  // #169: one default per scope — re-saving replaces instead of
  // appending a duplicate/conflicting row. App-level replace (no
  // unique constraint: the nullable scope columns defeat one).
  await prisma.$transaction([
    prisma.defaultSplit.deleteMany({ where: { userId: me.id, groupId, otherUserId } }),
    prisma.defaultSplit.create({ data: { userId: me.id, percentage, groupId, otherUserId } }),
  ]);
  revalidatePath("/settings");
  redirect(settingsFlashUrl("default-split", "notice", "default_split_saved"));
}

/** #169: remove one saved default split (owner-scoped). */
export async function removeDefaultSplitForm(formData: FormData) {
  const me = await requireUser();
  const id = String(formData.get("defaultSplitId") ?? "");
  if (id) await prisma.defaultSplit.deleteMany({ where: { id, userId: me.id } });
  revalidatePath("/settings");
  redirect(settingsFlashUrl("default-split", "notice", "default_split_removed"));
}

export async function updateProfileForm(formData: FormData) {
  const me = await requireUser();
  // #165: a blank/whitespace (or over-length) name is a form mistake,
  // not a server error. Validate first and flash back to Settings —
  // the save is all-or-nothing, so currency/live-conversion are not
  // half-applied when the name is rejected.
  const rawName = String(formData.get("name") ?? "").trim();
  if (!rawName) redirect(settingsFlashUrl("profile", "error", "name_required"));
  if (rawName.length > MAX_NAME_LEN) redirect(settingsFlashUrl("profile", "error", "name_too_long"));
  const name = rawName;
  const defaultCurrency = parseCurrencyForm(formData.get("defaultCurrency"), "/settings?card=profile");
  const liveCurrencyConversion = formData.get("liveCurrencyConversion") === "on";
  await prisma.user.update({ where: { id: me.id }, data: { name, defaultCurrency, liveCurrencyConversion } });
  revalidatePath("/settings");
  redirect(settingsFlashUrl("profile", "notice", "profile_updated"));
}

/**
 * #217/#277: save the session user's own payment-app handles.
 * Action-state instead of redirect-flash: every invalid field gets
 * its own inline error, typed values stay in the form (never in a
 * URL), and success confirms in-card with the exact stored forms.
 * All-or-nothing: one invalid handle saves none of them. Blank
 * clears that handle. Identity is the session user only.
 */
export async function updatePaymentHandlesAction(
  _prev: PaymentHandlesFormState,
  formData: FormData,
): Promise<PaymentHandlesFormState> {
  const me = await requireUser();
  const values: Record<PaymentProvider, string> = {
    venmo: String(formData.get("venmoHandle") ?? ""),
    cashApp: String(formData.get("cashAppHandle") ?? ""),
    paypal: String(formData.get("paypalHandle") ?? ""),
    zelle: String(formData.get("zelleHandle") ?? ""),
  };
  const { normalized, errors } = validatePaymentHandles(values);
  if (Object.keys(errors).length > 0) {
    return { status: "error", values, errors, saved: [] };
  }
  await prisma.user.update({
    where: { id: me.id },
    data: {
      venmoHandle: normalized.venmo,
      cashAppHandle: normalized.cashApp,
      paypalHandle: normalized.paypal,
      zelleHandle: normalized.zelle,
    },
  });
  revalidatePath("/settings");
  const providers: PaymentProvider[] = ["venmo", "cashApp", "paypal", "zelle"];
  return {
    status: "saved",
    values: {
      venmo: normalized.venmo ?? "",
      cashApp: normalized.cashApp ?? "",
      paypal: normalized.paypal ?? "",
      zelle: normalized.zelle ?? "",
    },
    errors: {},
    saved: providers
      .filter((provider) => normalized[provider])
      .map((provider) => `${PAYMENT_PROVIDER_LABEL[provider]} ${displayPaymentHandle(provider, normalized[provider]!)}`),
  };
}

/** Full JSON export of the SESSION user's data. */
export async function exportData() {
  const me = await requireUser();
  const data = await prisma.user.findUniqueOrThrow({
    where: { id: me.id },
    include: {
      // R2: only groups I actually belong to — an INVITED (or declined)
      // membership must not export the group's ledger to someone who
      // never accepted.
      memberships: { where: { status: "MEMBER" }, include: { group: { include: { expenses: { include: { splits: true, items: true } } } } } },
      paidExpenses: { include: { splits: true } },
      splits: { include: { expense: true } },
      settlementsSent: true,
      settlementsReceived: true,
      defaultSplits: true,
    },
  });
  const { passwordHash: _omit, ...safe } = data;
  return JSON.parse(JSON.stringify(safe, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
