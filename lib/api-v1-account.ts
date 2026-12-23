import { z } from "zod";
import { prisma } from "./db";
import type { User } from "./auth";
import { generateSessionToken, hashPassword, hashToken, validateNewPassword } from "./auth-utils";
import { decideSignup, isValidEmail, normalizeEmail } from "./friends";
import { isDisposableEmail } from "./disposable-domains";
import {
  checkEmailSendIpThrottle,
  checkEmailSendThrottle,
  checkSignupThrottle,
  clientIp,
  recordAttempt,
} from "./ratelimit";
import { parseGeo } from "./device";
import { existingAccountEmailHtml, getAppUrl, resetEmailHtml, sendEmail, verificationEmailHtml } from "./mail";
import { issueVerificationToken } from "./email-tokens";
import { RESET_TTL_MS, tokenExpiry, tokenState } from "./tokens";
import { capString, MAX_NAME_LEN, parseCurrency } from "./validate";
import { getMyExpenses } from "./data";
import { myShareEntries, summarizeInsights, type InsightsPeriod } from "./insights";
import { calendarDateInZone, calendarDateKey, validTimeZone, viewerCalendarNow } from "./viewer-time";
import { searchForUser } from "./search-data";
import { areFriends } from "./data";
import { FEEDBACK_CATEGORIES, FEEDBACK_DAILY_LIMIT, FEEDBACK_MAX_CHARS } from "./feedback";
import { apiError, apiJson, publicProfile, requireBearerUser } from "./api-v1";
import { normalizePaymentHandle, type PaymentProvider } from "./payment-handoff";
import { reportAuthFailure } from "./report-error";
import { deleteOwnAccount } from "./account-deletion";
import { FLASH_MESSAGES } from "./flash";

// Mobile API v1 account surface (chunk 1d): insights, search, push
// registration, profile/settings, feedback, export, and the auth
// completion flows (signup / verify-email / forgot / reset). Every
// handler mirrors its web counterpart's guard order and semantics;
// money stays integer cents and errors keep the one shape.

type Headers = { get(name: string): string | null };

async function bearerOr401(headers: Headers): Promise<User | Response> {
  const user = await requireBearerUser(headers);
  return user ?? apiError(401, "unauthorized", "Sign in to continue.");
}
const isResponse = (v: User | Response): v is Response => v instanceof Response;

async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}
const invalidBody = (what: string) => apiError(400, "invalid_request", `Send a JSON body with ${what}.`);

/** Run after the response when possible so timing cannot reveal
 *  whether mail was dispatched (mirrors the web actions). Outside a
 *  request scope (tests) this falls back to running inline. */
async function inBackground(task: () => Promise<unknown>, flow = "background") {
  // #143: internal failures are reported (flow tag only), never
  // swallowed silently and never surfaced to the caller.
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

// ---------------------------------------------------------------- insights

const PERIODS: InsightsPeriod[] = ["this-month", "last-month", "6-months"];

export async function insightsResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const raw = new URL(request.url).searchParams.get("period");
  if (raw !== null && !PERIODS.includes(raw as InsightsPeriod)) {
    return apiError(400, "invalid_period", "Period must be this-month, last-month, or 6-months.");
  }
  const period = (raw ?? "this-month") as InsightsPeriod;
  const currency = me.defaultCurrency;
  const expenses = await getMyExpenses(me.id);
  // #146: mobile sends its IANA zone so "this month" is the device's
  // local month; absent/invalid falls back to UTC (old clients).
  const timeZone = validTimeZone(request.headers.get("x-time-zone"));
  const now = new Date();
  const summary = summarizeInsights(
    myShareEntries(expenses, me.id, currency),
    period,
    viewerCalendarNow(now, timeZone),
  );
  return apiJson({
    currency,
    period: summary.period,
    timeZone: timeZone ?? "UTC",
    today: calendarDateKey(calendarDateInZone(now, timeZone)),
    totalCents: summary.totalCents,
    previousTotalCents: summary.previousTotalCents,
    deltaCents: summary.deltaCents,
    categories: summary.categories,
    topExpenses: summary.topExpenses.map((e) => ({
      id: e.id,
      description: e.description,
      category: e.category,
      date: e.date.toISOString(),
      cents: e.cents,
      where: e.where,
    })),
    monthlyTrend: summary.monthlyTrend,
    thisMonthTotalCents: summary.thisMonthTotalCents,
    thisMonthTopCategory: summary.thisMonthTopCategory,
  });
}

// ------------------------------------------------------------------ search

export async function searchResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const q = new URL(request.url).searchParams.get("q") ?? "";
  // Same scoping, ranking, caps, and short-query behavior as the web
  // overlay: searchForUser only ever reads the viewer's own data.
  const results = await searchForUser(me.id, q);
  return apiJson({
    friends: results.friends,
    groups: results.groups,
    expenses: results.expenses.map((e) => ({
      id: e.id,
      description: e.description,
      amountCents: e.amountInCents,
      currency: e.currency,
      date: e.date,
      groupName: e.groupName,
      paidByName: e.paidByName,
      paidByMe: e.paidByMe,
      voided: e.voided,
      hasReceipt: e.hasReceipt,
    })),
    // Web actions carry navigation hrefs; the app needs the kind and
    // the target id, extracted from the same href the web would open.
    actions: results.actions.map((a) => {
      const friend = a.href?.match(/[?&](?:friend|person)=([^&]+)/)?.[1] ?? null;
      const group = a.href?.match(/^\/groups\/([^?]+)/)?.[1] ?? null;
      return {
        kind: a.kind,
        label: a.label,
        ...(friend ? { friendId: decodeURIComponent(friend) } : {}),
        ...(group ? { groupId: decodeURIComponent(group) } : {}),
      };
    }),
  });
}

// ------------------------------------------------------------- push tokens

export const PUSH_TOKEN_CAP = 10;
const pushRegisterSchema = z.object({
  token: z.string().min(10).max(1024),
  platform: z.enum(["android", "ios"]),
});
const pushDeleteSchema = z.object({ token: z.string().min(10).max(1024) });

/**
 * Registration storage only — no push sending until provider
 * credentials exist. Idempotent: the token is unique, so re-registering
 * refreshes lastSeenAt, and a device that changes accounts reassigns
 * its row to the new owner (the previous owner stops receiving that
 * device's pushes, which is the safe direction).
 */
export async function registerPushTokenResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = pushRegisterSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("token and platform (android or ios)");
  const { token, platform } = parsed.data;
  const existing = await prisma.pushToken.findUnique({ where: { token } });
  if (!existing || existing.userId !== me.id) {
    const mine = await prisma.pushToken.count({ where: { userId: me.id } });
    if (mine >= PUSH_TOKEN_CAP) {
      return apiError(409, "push_token_limit", `At most ${PUSH_TOKEN_CAP} devices can be registered.`);
    }
  }
  await prisma.pushToken.upsert({
    where: { token },
    create: { userId: me.id, token, platform },
    update: { userId: me.id, platform, lastSeenAt: new Date() },
  });
  return apiJson({ registered: true, platform });
}

export async function deletePushTokenResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = pushDeleteSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("token");
  // Only the owner's row can be removed; deleting twice is a no-op.
  const removed = await prisma.pushToken.deleteMany({ where: { token: parsed.data.token, userId: me.id } });
  return apiJson({ deleted: removed.count === 1 });
}

// -------------------------------------------------------- profile/settings

const profilePatchSchema = z
  .object({
    name: z.string().min(1).max(MAX_NAME_LEN).optional(),
    defaultCurrency: z.string().min(3).max(3).optional(),
    // #217: own payment handles; null or "" clears, absent = untouched.
    paymentHandles: z
      .object({
        venmo: z.string().max(254).nullable().optional(),
        cashApp: z.string().max(254).nullable().optional(),
        paypal: z.string().max(254).nullable().optional(),
        zelle: z.string().max(254).nullable().optional(),
      })
      .optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.defaultCurrency !== undefined || v.paymentHandles !== undefined,
  );

export async function patchProfileResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = profilePatchSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("name, defaultCurrency and/or paymentHandles");
  const data: {
    name?: string;
    defaultCurrency?: string;
    venmoHandle?: string | null;
    cashAppHandle?: string | null;
    paypalHandle?: string | null;
    zelleHandle?: string | null;
  } = {};
  if (parsed.data.name !== undefined) {
    const name = capString(parsed.data.name, MAX_NAME_LEN, "name");
    if (!name) return apiError(400, "name_required", "Name is required.");
    data.name = name;
  }
  if (parsed.data.defaultCurrency !== undefined) {
    try {
      data.defaultCurrency = parseCurrency(parsed.data.defaultCurrency);
    } catch {
      return apiError(400, "invalid_currency", "Currency must be a 3-letter code.");
    }
  }
  if (parsed.data.paymentHandles !== undefined) {
    const fields: [PaymentProvider, "venmoHandle" | "cashAppHandle" | "paypalHandle" | "zelleHandle"][] = [
      ["venmo", "venmoHandle"],
      ["cashApp", "cashAppHandle"],
      ["paypal", "paypalHandle"],
      ["zelle", "zelleHandle"],
    ];
    for (const [provider, column] of fields) {
      const raw = parsed.data.paymentHandles[provider];
      if (raw === undefined) continue;
      const normalized = normalizePaymentHandle(provider, raw ?? "");
      if (normalized === undefined) {
        return apiError(400, "payment_handle_invalid", `That ${provider} handle doesn't look right.`);
      }
      data[column] = normalized;
    }
  }
  const updated = await prisma.user.update({ where: { id: me.id }, data });
  return apiJson({ user: publicProfile(updated) });
}

const accountDeleteSchema = z.object({ currentPassword: z.string().min(1).max(1024) });

/** Same rules as the web Settings form (lib/account-deletion.ts). A
 *  wrong password is 403, not 401: the session is still good, and
 *  clients treat 401 as "signed out". */
export async function deleteAccountResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = accountDeleteSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("currentPassword");
  const result = await deleteOwnAccount(me, parsed.data.currentPassword, clientIp(request.headers));
  if (!result.deleted) {
    const status = result.code === "too_many_attempts" ? 429 : 403;
    return apiError(status, result.code, FLASH_MESSAGES[result.code]);
  }
  return apiJson({ deleted: true });
}

const defaultSplitSchema = z.object({
  percentage: z.number().int().min(0).max(100),
  groupId: z.string().min(1).optional(),
  otherUserId: z.string().min(1).optional(),
});

const defaultSplitShape = (row: {
  id: string;
  percentage: number;
  groupId: string | null;
  otherUserId: string | null;
  group: { name: string } | null;
  otherUser: { name: string } | null;
}) => ({
  id: row.id,
  percentage: row.percentage,
  groupId: row.groupId,
  groupName: row.group?.name ?? null,
  otherUserId: row.otherUserId,
  otherUserName: row.otherUser?.name ?? null,
});

export async function getDefaultSplitResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const rows = await prisma.defaultSplit.findMany({
    where: { userId: me.id },
    include: { group: { select: { name: true } }, otherUser: { select: { name: true } } },
    orderBy: { id: "asc" },
  });
  return apiJson({ defaultSplits: rows.map(defaultSplitShape) });
}

export async function putDefaultSplitResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = defaultSplitSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("percentage (integer 0-100), optional groupId/otherUserId");
  const { percentage, groupId, otherUserId } = parsed.data;
  // Same guards as the web settings action.
  if (groupId) {
    const m = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
    if (!m || m.status !== "MEMBER") return apiError(404, "group_not_found", "Group not found.");
  }
  if (otherUserId && !(await areFriends(me.id, otherUserId))) {
    return apiError(400, "not_your_friend", "Default splits can only name a friend.");
  }
  // Web semantics: each save appends a row; settings lists them all.
  const row = await prisma.defaultSplit.create({
    data: { userId: me.id, percentage, groupId: groupId ?? null, otherUserId: otherUserId ?? null },
    include: { group: { select: { name: true } }, otherUser: { select: { name: true } } },
  });
  return apiJson({ defaultSplit: defaultSplitShape(row) }, 201);
}

const feedbackSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES).default("other"),
  message: z.string().min(1).max(FEEDBACK_MAX_CHARS + 1),
});

export async function feedbackResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = feedbackSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("category (bug, idea, or other) and message");
  const message = parsed.data.message.trim();
  if (!message) return apiError(400, "feedback_empty", "Write a message first.");
  if (message.length > FEEDBACK_MAX_CHARS) {
    return apiError(400, "feedback_too_long", `Feedback is limited to ${FEEDBACK_MAX_CHARS} characters.`);
  }
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const sentToday = await prisma.feedback.count({ where: { userId: me.id, createdAt: { gte: since } } });
  if (sentToday >= FEEDBACK_DAILY_LIMIT) {
    return apiError(429, "feedback_throttled", "Daily feedback limit reached. Try again tomorrow.");
  }
  await prisma.feedback.create({ data: { userId: me.id, category: parsed.data.category, message } });
  return apiJson({ sent: true }, 201);
}

// ------------------------------------------------------------------ export

/** Bearer twin of the web export: the signed-in user's data only,
 *  same query and same omissions (no password material, member
 *  groups only). No userId parameter exists to abuse. */
export async function exportResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const data = await prisma.user.findUniqueOrThrow({
    where: { id: me.id },
    include: {
      memberships: { where: { status: "MEMBER" }, include: { group: { include: { expenses: { include: { splits: true, items: true } } } } } },
      paidExpenses: { include: { splits: true } },
      splits: { include: { expense: true } },
      settlementsSent: true,
      settlementsReceived: true,
      defaultSplits: true,
    },
  });
  const { passwordHash: _omit, ...safe } = data;
  const body = JSON.stringify(safe, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="splitmojo-export.json"',
      "Cache-Control": "no-store",
    },
  });
}

// ------------------------------------------------------------ auth: signup

const signupSchema = z.object({ name: z.string().max(MAX_NAME_LEN + 1), email: z.string().min(1).max(320) });

async function sendVerification(userId: string, email: string) {
  const raw = await issueVerificationToken(userId);
  const link = `${getAppUrl()}/verify-email?token=${encodeURIComponent(raw)}`;
  return sendEmail({ to: email, subject: "Verify your SplitMojo email", html: verificationEmailHtml(link) });
}

/**
 * Mobile twin of the web signup action. No password is collected here
 * (pre-hijack guard): the emailed setup link's token is completed via
 * verify-email, which sets the password. Every non-throttled path
 * returns the same generic check-email outcome, so the response never
 * reveals whether the email was new, a placeholder claim, or already
 * registered.
 */
export async function signupResponse(request: Request): Promise<Response> {
  const parsed = signupSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("name and email");
  const ip = clientIp(request.headers);
  const name = capString(parsed.data.name, MAX_NAME_LEN, "name");
  const email = normalizeEmail(parsed.data.email);
  if (await checkSignupThrottle(ip)) {
    await recordAttempt("signup", email, ip, false);
    return apiError(429, "too_many_attempts", "Too many attempts. Try again later.");
  }
  if (!name) return apiError(400, "name_required", "Name is required.");
  if (!isValidEmail(email)) return apiError(400, "invalid_email", "Enter a valid email address.");
  if (isDisposableEmail(email)) {
    await recordAttempt("signup", email, ip, false);
    return apiError(400, "disposable_email", "Disposable email addresses cannot be used.");
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  const decision = decideSignup(existing ? { id: existing.id, email: existing.email, isPlaceholder: existing.isPlaceholder } : null);
  const generic = () => apiJson({ status: "check_email" });
  const mailThrottled =
    (await checkEmailSendThrottle("verify_signup", email)) || (await checkEmailSendIpThrottle("verify_signup", ip));
  if (decision.kind === "duplicate-email") {
    await recordAttempt("signup", email, ip, false);
    if (!mailThrottled) {
      await sendEmail({ to: email, subject: "Your SplitMojo account", html: existingAccountEmailHtml() });
      await recordAttempt("verify_signup", email, ip, true);
    }
    return generic();
  }
  let userId: string;
  if (decision.kind === "claim-placeholder") {
    userId = decision.userId;
  } else {
    const geo = parseGeo(request.headers);
    const user = await prisma.user.create({
      data: { name, email, signupCountry: geo.country, signupRegion: geo.region, signupCity: geo.city },
    });
    userId = user.id;
  }
  await recordAttempt("signup", email, ip, true);
  if (mailThrottled) return generic();
  const sent = await sendVerification(userId, email);
  if (!sent.ok) return apiError(503, "signup_send_failed", "Could not send the verification email. Try again.");
  await recordAttempt("verify_signup", email, ip, true);
  return generic();
}

const verifyEmailSchema = z.object({
  token: z.string().min(1).max(512),
  name: z.string().max(MAX_NAME_LEN + 1),
  password: z.string().min(1).max(256),
});

/** Complete signup from the emailed setup token: sets the password,
 *  marks the email verified, claims placeholders. Token consumed
 *  atomically; a bearer session for a DIFFERENT account is refused
 *  with the token left unconsumed, mirroring the web session guard. */
export async function verifyEmailResponse(request: Request): Promise<Response> {
  const parsed = verifyEmailSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("token, name, and password");
  const { token: raw, password } = parsed.data;
  const name = capString(parsed.data.name, MAX_NAME_LEN, "name");
  const token = await prisma.emailVerificationToken
    .findUnique({ where: { tokenHash: hashToken(raw) } })
    .catch(() => null);
  if (!token || tokenState(token) !== "valid") {
    return apiError(400, "setup_link_invalid", "This setup link is invalid or has expired.");
  }
  const me = await requireBearerUser(request.headers);
  if (me && me.id !== token.userId) {
    return apiError(409, "setup_link_other_account", "This setup link belongs to a different account.");
  }
  if (!name) return apiError(400, "name_required", "Name is required.");
  const pwError = validateNewPassword(password);
  if (pwError) {
    return apiError(400, pwError.includes("too long") ? "password_too_long" : "password_too_short", pwError);
  }
  const consumed = await prisma.emailVerificationToken.updateMany({
    where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) {
    return apiError(400, "setup_link_invalid", "This setup link is invalid or has expired.");
  }
  const passwordHash = await hashPassword(password);
  await prisma.session.deleteMany({ where: { userId: token.userId } });
  await prisma.user.update({
    where: { id: token.userId },
    data: { name, passwordHash, emailVerifiedAt: new Date(), isPlaceholder: false },
  });
  return apiJson({ status: "account_ready" });
}

// ------------------------------------------------- auth: forgot and reset

const emailOnlySchema = z.object({ email: z.string().min(1).max(320) });

async function sendReset(userId: string, email: string) {
  await prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  const raw = generateSessionToken();
  await prisma.passwordResetToken.create({
    data: { tokenHash: hashToken(raw), userId, expiresAt: tokenExpiry(RESET_TTL_MS) },
  });
  const link = `${getAppUrl()}/reset-password?token=${encodeURIComponent(raw)}`;
  return sendEmail({ to: email, subject: "Reset your SplitMojo password", html: resetEmailHtml(link) });
}

/** ALWAYS answers generically, exactly like the web: existing,
 *  placeholder, unknown, and throttled emails are indistinguishable,
 *  and the send happens in the background so timing reveals nothing. */
export async function forgotPasswordResponse(request: Request): Promise<Response> {
  const parsed = emailOnlySchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("email");
  const ip = clientIp(request.headers);
  const email = normalizeEmail(parsed.data.email);
  if (
    isValidEmail(email) &&
    !(await checkEmailSendThrottle("password_reset", email)) &&
    !(await checkEmailSendIpThrottle("password_reset", ip))
  ) {
    // Lookup + send in the background (#143): outward response and
    // timing never depend on account existence; failures reported.
    await inBackground(async () => {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user && !user.isPlaceholder) {
        await recordAttempt("password_reset", email, ip, true);
        const sent = await sendReset(user.id, email);
        if (!sent.ok) throw new Error("password reset email failed");
      }
    }, "forgot_password");
  }
  return apiJson({ status: "check_email" });
}

const resetSchema = z.object({
  token: z.string().min(1).max(512),
  password: z.string().min(1).max(256),
  name: z.string().max(MAX_NAME_LEN + 1).optional(),
});

/** Consume a reset token atomically: new password, email verified,
 *  ALL sessions revoked, every trusted device un-trusted, pending
 *  device challenges dropped — identical to the web action. A first
 *  password (never-claimed account) may also set the display name. */
export async function resetPasswordResponse(request: Request): Promise<Response> {
  const parsed = resetSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("token and password");
  const { token: raw, password } = parsed.data;
  const token = await prisma.passwordResetToken
    .findUnique({ where: { tokenHash: hashToken(raw) } })
    .catch(() => null);
  if (!token || tokenState(token) !== "valid") {
    return apiError(400, "reset_link_invalid", "This reset link is invalid or has expired.");
  }
  const pwError = validateNewPassword(password);
  if (pwError) {
    return apiError(400, pwError.includes("too long") ? "password_too_long" : "password_too_short", pwError);
  }
  const consumed = await prisma.passwordResetToken.updateMany({
    where: { id: token.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) {
    return apiError(400, "reset_link_invalid", "This reset link is invalid or has expired.");
  }
  const passwordHash = await hashPassword(password);
  const prior = await prisma.user.findUnique({ where: { id: token.userId }, select: { passwordHash: true } });
  const firstPassword = !prior?.passwordHash;
  const chosenName = firstPassword && parsed.data.name ? capString(parsed.data.name, MAX_NAME_LEN, "name") : null;
  await prisma.user.update({
    where: { id: token.userId },
    data: { passwordHash, emailVerifiedAt: new Date(), isPlaceholder: false, ...(chosenName ? { name: chosenName } : {}) },
  });
  await prisma.session.deleteMany({ where: { userId: token.userId } });
  await prisma.trustedDevice.deleteMany({ where: { userId: token.userId } });
  await prisma.loginChallenge.deleteMany({ where: { userId: token.userId, usedAt: null } });
  return apiJson({ status: "password_updated" });
}
