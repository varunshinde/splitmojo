import { z } from "zod";
import { groupWithWaiting, openTo, partyExpenses, withInviteeNames } from "./expense-access";
import { prisma } from "./db";
import type { User } from "./auth";
import { generateSessionToken, hashPassword, hashToken, validateNewPassword, verifyPassword } from "./auth-utils";
import { decideSignup, isValidEmail, normalizeEmail } from "./friends";
import { isDisposableEmail } from "./disposable-domains";
import {
  checkEmailSendIpThrottle,
  checkEmailSendThrottle,
  checkSettingsPwLockout,
  checkSignupThrottle,
  clientIp,
  recordAttempt,
} from "./ratelimit";
import { describeDevice, hashDeviceToken, locationLabel, parseGeo } from "./device";
import { existingAccountEmailHtml, getAppUrl, resetEmailHtml, sendEmail, verificationEmailHtml } from "./mail";
import { issueVerificationToken } from "./email-tokens";
import { RESET_TTL_MS, tokenExpiry, tokenState } from "./tokens";
import { capString, MAX_NAME_LEN, parseCurrency } from "./validate";
import { getMyExpenses } from "./data";
import {
  categoryCoinParts,
  currentMonthKey,
  hasSpendingStory,
  myShareEntries,
  parseInsightsSelection,
  spentWithChoices,
  summarizeInsights,
  summarizeInsightsRange,
  type InsightsPeriod,
  type SpentWith,
} from "./insights";
import { calendarDateInZone, calendarDateKey, validTimeZone, viewerCalendarNow } from "./viewer-time";
import { searchForUser } from "./search-data";
import { areFriends } from "./data";
import { FEEDBACK_CATEGORIES, FEEDBACK_DAILY_LIMIT, FEEDBACK_MAX_CHARS } from "./feedback";
import { apiError, apiJson, bearerToken, paidShape, publicProfile, requireBearerUser } from "./api-v1";
import { publicUserSelect } from "./data";
import { normalizePaymentHandle, type PaymentProvider } from "./payment-handoff";
import { reportAuthFailure } from "./report-error";
import { deleteOwnAccount } from "./account-deletion";
import { rememberTimeZone } from "./api-v1-notifications";
import { passwordWasChanged } from "./notifications";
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

const EXPLORER_PERIODS = ["7d", "30d", "month", "6m", "all"];

/**
 * GET /api/v1/insights/explorer — the web Insights page as JSON: the
 * same range core (summarizeInsightsRange), so a figure here is the
 * figure there. `period` is 7d, 30d, month (default), 6m or all;
 * `month` is YYYY-MM, a future month clamps to the current one;
 * `with` is a value from `spentWithChoices`, and one that no longer
 * applies falls back to everyone (`spentWith` echoes what was used).
 */
export async function insightsExplorerResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const params = new URL(request.url).searchParams;
  const period = params.get("period") ?? "month";
  if (!EXPLORER_PERIODS.includes(period)) {
    return apiError(400, "invalid_period", "Period must be 7d, 30d, month, 6m, or all.");
  }
  const month = params.get("month");
  if (month !== null && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    return apiError(400, "invalid_month", "Month must look like 2026-12.");
  }
  const timeZone = validTimeZone(request.headers.get("x-time-zone"));
  const now = new Date();
  const calendarNow = viewerCalendarNow(now, timeZone);
  const selection = parseInsightsSelection(period, month ?? undefined, calendarNow);
  const currency = me.defaultCurrency;
  const entries = myShareEntries(await getMyExpenses(me.id), me.id, currency);
  const choices = spentWithChoices(entries, me.id);
  const chosen = choices.find((choice) => choice.value === params.get("with")) ?? null;
  const spentWith: SpentWith = chosen ? { type: chosen.kind, id: chosen.id } : { type: "everyone" };
  const summary = summarizeInsightsRange(entries, selection, spentWith, me.id, calendarNow);
  return apiJson({
    currency,
    timeZone: timeZone ?? "UTC",
    today: calendarDateKey(calendarDateInZone(now, timeZone)),
    currentMonth: currentMonthKey(calendarNow),
    period: selection.kind,
    month: selection.month,
    label: summary.range.label,
    previousLabel: summary.range.previousLabel,
    isPartial: summary.range.isPartial,
    spentWith: chosen?.value ?? null,
    spentWithChoices: choices.map(({ value, kind, name, count }) => ({ value, kind, name, count })),
    totalCents: summary.totalCents,
    deltaCents: summary.deltaCents,
    dailyAverageCents: summary.dailyAverageCents,
    expenseCount: summary.expenseCount,
    convertedFromCurrencies: summary.convertedFromCurrencies,
    categories: summary.categories,
    categoryParts: categoryCoinParts(summary.categories, 5),
    story: hasSpendingStory(summary)
      ? { topCategory: summary.topCategory, sharedMost: summary.sharedMost, biggestJump: summary.biggestJump }
      : null,
    buckets: summary.buckets,
    heatmap: summary.heatmap,
    heatmapLabel: summary.heatmapLabel,
    biggestDayKey: summary.biggestDay?.key ?? null,
    whoCovered: summary.whoCovered,
    frontedForOthersCents: summary.frontedForOthersCents,
    topExpenseIds: summary.topExpenses.map((entry) => entry.id),
    expenses: summary.entries.map((entry) => ({
      id: entry.id,
      description: entry.description,
      category: entry.category,
      date: entry.date.toISOString().slice(0, 10),
      cents: entry.cents,
      where: entry.where,
    })),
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
 * Registers this phone for push; sending is in lib/notifications.ts and
 * off until PUSH_SENDING=on. The app calls this every time it opens and
 * sends `X-Time-Zone`, which quiet hours follow. Idempotent: the token is
 * unique, so re-registering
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
  await rememberTimeZone(me.id, request.headers.get("x-time-zone")).catch((error) => reportAuthFailure("push_time_zone", error));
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
    // #126: the "Pay in" choice when settling up. Off by default.
    liveCurrencyConversion: z.boolean().optional(),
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
    (v) =>
      v.name !== undefined ||
      v.defaultCurrency !== undefined ||
      v.liveCurrencyConversion !== undefined ||
      v.paymentHandles !== undefined,
  );

export async function patchProfileResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = profilePatchSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("name, defaultCurrency, liveCurrencyConversion and/or paymentHandles");
  const data: {
    name?: string;
    defaultCurrency?: string;
    liveCurrencyConversion?: boolean;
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
  if (parsed.data.liveCurrencyConversion !== undefined) {
    data.liveCurrencyConversion = parsed.data.liveCurrencyConversion;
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
  // Same guards as the web settings action (#169): one scope per
  // default — group and friend together is rejected, not half-stored.
  if (groupId && otherUserId) {
    return apiError(400, "default_split_scope", "Pick a group or a friend, not both.");
  }
  if (groupId) {
    const m = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
    if (!m || m.status !== "MEMBER") return apiError(404, "group_not_found", "Group not found.");
  }
  if (otherUserId && !(await areFriends(me.id, otherUserId))) {
    return apiError(400, "not_your_friend", "Default splits can only name a friend.");
  }
  // Web semantics (#169): one default per scope — re-saving the same
  // scope replaces the old row instead of appending a duplicate.
  // (Earlier API versions appended; clients should treat PUT as an
  // upsert keyed by scope: global, one group, or one friend.)
  const [, row] = await prisma.$transaction([
    prisma.defaultSplit.deleteMany({
      where: { userId: me.id, groupId: groupId ?? null, otherUserId: otherUserId ?? null },
    }),
    prisma.defaultSplit.create({
      data: { userId: me.id, percentage, groupId: groupId ?? null, otherUserId: otherUserId ?? null },
      include: { group: { select: { name: true } }, otherUser: { select: { name: true } } },
    }),
  ]);
  return apiJson({ defaultSplit: defaultSplitShape(row) }, 201);
}

/** DELETE one default split by id — owner-scoped, mirroring the web
 *  Settings remove button. Another user's id is a plain 404. */
export async function deleteDefaultSplitResponse(request: Request, id: string): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const removed = await prisma.defaultSplit.deleteMany({ where: { id, userId: me.id } });
  if (removed.count !== 1) return apiError(404, "default_split_not_found", "Default split not found.");
  return apiJson({ deleted: true });
}

// --------------------------------------------------------------- activity

export const ACTIVITY_DEFAULT_LIMIT = 50;
export const ACTIVITY_MAX_LIMIT = 100;

interface ActivityCursor {
  at: string;
  key: string;
}

function encodeActivityCursor(cursor: ActivityCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeActivityCursor(raw: string): ActivityCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<ActivityCursor>;
    if (typeof parsed.at !== "string" || typeof parsed.key !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.at)) || !/^[esd]-/.test(parsed.key)) return null;
    return { at: parsed.at, key: parsed.key };
  } catch {
    return null;
  }
}

/** Cursor filter for one feed source. Feed order is createdAt desc,
 *  then key desc, where key is `<kind>-<id>` (e=expense, s=settlement,
 *  d=decline). At the cursor's exact timestamp, a source whose kind
 *  letter sorts after the cursor's has all its rows BEFORE the cursor
 *  (exclude the whole timestamp), one sorting before has them all
 *  after (include it), and the cursor's own source compares ids. */
function activityCursorWhere(kind: "e" | "s" | "d" | "x", cursor: ActivityCursor | null) {
  if (!cursor) return {};
  const at = new Date(cursor.at);
  const cursorKind = cursor.key[0];
  if (kind > cursorKind) return { createdAt: { lt: at } };
  if (kind < cursorKind) return { createdAt: { lte: at } };
  return {
    OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.key.slice(2) } }],
  };
}

/**
 * GET /api/v1/activity — the web Activity page as JSON. Same
 * sources, same scoping, same rendered wording: active expenses I
 * paid for or share, expense deletion/restore records, settlements
 * I am a party to, and friend-request declines
 * involving me. Derived from my own records, so a stranger's activity
 * can never appear. Newest first; `?limit=` (default 50, max 100) and
 * an opaque `?cursor=` from the previous response's `nextCursor`
 * (null when the feed is exhausted).
 */
export async function activityResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const params = new URL(request.url).searchParams;
  const rawLimit = params.get("limit");
  let limit = ACTIVITY_DEFAULT_LIMIT;
  if (rawLimit !== null) {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return apiError(400, "invalid_limit", `Limit must be a positive integer (max ${ACTIVITY_MAX_LIMIT}).`);
    }
    limit = Math.min(parsed, ACTIVITY_MAX_LIMIT);
  }
  const rawCursor = params.get("cursor");
  const cursor = rawCursor === null ? null : decodeActivityCursor(rawCursor);
  if (rawCursor !== null && !cursor) {
    return apiError(400, "invalid_cursor", "Cursor is not valid. Start again without a cursor.");
  }
  const take = limit + 1;
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  // Cursor filters ride in AND: the same-kind cursor filter is itself
  // an OR, and spreading it beside the scoping OR would replace the
  // user scope instead of narrowing it.
  const [expenseRows, settlements, declineRows, expenseEventRows] = await Promise.all([
    prisma.expense.findMany({
      where: {
        voidedAt: null,
        AND: [partyExpenses(me.id), activityCursorWhere("e", cursor)],
      },
      include: {
        splits: { include: { user: { select: publicUserSelect } } },
        paidBy: { select: publicUserSelect },
        group: groupWithWaiting,
      },
      orderBy,
      take,
    }),
    prisma.settlement.findMany({
      where: {
        OR: [{ fromUserId: me.id }, { toUserId: me.id }],
        AND: [activityCursorWhere("s", cursor)],
      },
      include: {
        fromUser: { select: publicUserSelect },
        toUser: { select: publicUserSelect },
        group: { select: { id: true, name: true } },
      },
      orderBy,
      take,
    }),
    prisma.activity.findMany({
      where: {
        type: "friend_request_declined",
        OR: [{ subjectId: me.id }, { userId: me.id }],
        AND: [activityCursorWhere("d", cursor)],
      },
      orderBy,
      take,
    }),
    prisma.activity.findMany({
      where: {
        type: { in: ["expense_voided", "expense_restored"] },
        OR: [
          { userId: me.id },
          { subjectId: me.id },
          { data: { path: ["participantIds"], array_contains: me.id } },
          { group: { members: { some: { userId: me.id, status: "MEMBER" } } } },
        ],
        AND: [openTo(me.id), activityCursorWhere("x", cursor)],
      },
      include: { group: { select: { id: true, name: true } } },
      orderBy,
      take,
    }).catch(() => []),
  ]);
  const expenses = await withInviteeNames(me.id, expenseRows);
  const otherIds = [
    ...new Set(
      [
        ...declineRows.map((r) => (r.subjectId === me.id ? r.userId : r.subjectId)),
        ...expenseEventRows.map((r) => r.userId),
      ].filter(Boolean) as string[],
    ),
  ];
  const otherUsers = otherIds.length
    ? await prisma.user.findMany({
        where: { id: { in: otherIds } },
        select: { id: true, name: true },
      })
    : [];
  const otherName = new Map(otherUsers.map((u) => [u.id, u.name]));
  const personRef = (u: { id: string; name: string }) => ({ id: u.id, name: u.name });
  const meRef = { id: me.id, name: me.name };

  type Item = {
    id: string;
    type: "expense" | "settlement" | "friend_request_declined" | "expense_deleted" | "expense_restored";
    actor: { id: string; name: string } | null;
    subject: { id: string; name: string } | null;
    group: { id: string; name: string } | null;
    message: string;
    data: Record<string, unknown>;
    createdAt: string;
    _key: string;
    _at: number;
  };
  const items: Item[] = [
    ...expenses.map((e): Item => ({
      id: e.id,
      type: "expense",
      actor: personRef(e.paidBy),
      subject: null,
      group: e.group ? { id: e.group.id, name: e.group.name } : null,
      message: `${e.paidById === me.id ? "You" : e.paidBy.name} paid for \u201c${e.description}\u201d`,
      data: {
        expenseId: e.id,
        description: e.description,
        category: e.category,
        amountCents: e.amountInCents,
        currency: e.currency,
        date: e.date.toISOString().slice(0, 10),
        voided: e.voidedAt !== null,
        deleted: e.voidedAt !== null,
        hasReceipt: e.receiptId !== null,
        participants: e.splits.map((s) => personRef(s.user)),
        // Null when I paid but am not in the split.
        myShareCents: e.splits.find((s) => s.userId === me.id)?.amountOwedInCents ?? null,
      },
      createdAt: e.createdAt.toISOString(),
      _key: `e-${e.id}`,
      _at: e.createdAt.getTime(),
    })),
    ...settlements.map((s): Item => ({
      id: s.id,
      type: "settlement",
      actor: personRef(s.fromUser),
      subject: personRef(s.toUser),
      group: s.group ? { id: s.group.id, name: s.group.name } : null,
      message: `${s.fromUserId === me.id ? "You" : s.fromUser.name} paid ${s.toUserId === me.id ? "you" : s.toUser.name}`,
      data: {
        settlementId: s.id,
        amountCents: s.amountInCents,
        currency: s.currency,
        ...paidShape(s),
        status: s.status,
        recordedById: s.recordedById,
        countsTowardBalance: s.status === "CONFIRMED" || s.status === "VOID_REQUESTED",
      },
      createdAt: s.createdAt.toISOString(),
      _key: `s-${s.id}`,
      _at: s.createdAt.getTime(),
    })),
    ...expenseEventRows.map((r): Item => {
      const d = (r.data ?? {}) as Record<string, unknown>;
      const actor = r.userId === me.id ? meRef : r.userId ? { id: r.userId, name: otherName.get(r.userId) ?? "Former user" } : null;
      const description = String(d.description ?? "an expense");
      const restored = r.type === "expense_restored";
      return {
        id: r.id,
        type: restored ? "expense_restored" : "expense_deleted",
        actor,
        subject: null,
        group: r.group ? { id: r.group.id, name: r.group.name } : null,
        message: `${r.userId === me.id ? "You" : actor?.name ?? "Someone"} ${restored ? "restored" : "deleted"} \u201c${description}\u201d`,
        data: {
          expenseId: typeof d.expenseId === "string" ? d.expenseId : null,
          description,
          amountCents: typeof d.amountInCents === "number" ? d.amountInCents : null,
          currency: typeof d.currency === "string" ? d.currency : me.defaultCurrency,
          deleted: !restored,
        },
        createdAt: r.createdAt.toISOString(),
        _key: `x-${r.id}`,
        _at: r.createdAt.getTime(),
      };
    }),
    ...declineRows.map((r): Item => {
      const iAmRequester = r.subjectId === me.id;
      const otherId = iAmRequester ? r.userId : r.subjectId;
      const other = otherId ? { id: otherId, name: otherName.get(otherId) ?? "Former user" } : null;
      return {
        id: r.id,
        type: "friend_request_declined",
        actor: iAmRequester ? other : meRef,
        subject: iAmRequester ? meRef : other,
        group: null,
        message: iAmRequester
          ? `${other?.name ?? "A user"} declined your friend request`
          : `You declined a friend request from ${other?.name ?? "a user"}`,
        data: { declinedByMe: !iAmRequester },
        createdAt: r.createdAt.toISOString(),
        _key: `d-${r.id}`,
        _at: r.createdAt.getTime(),
      };
    }),
  ].sort((a, b) => b._at - a._at || (a._key < b._key ? 1 : -1));

  const page = items.slice(0, limit);
  const last = page[page.length - 1];
  return apiJson({
    activity: page.map(({ _key, _at, ...item }) => item),
    nextCursor:
      items.length > limit && last
        ? encodeActivityCursor({ at: last.createdAt, key: last._key })
        : null,
  });
}

// --------------------------------------------------------- change password

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(1).max(1024),
});

/**
 * POST /api/v1/auth/change-password — mobile twin of the web Settings
 * form, same guard order: settings-password lockout (5 failures,
 * 15-minute lock, shared with delete-account), current-password check
 * recorded as a settings_pw attempt, then the shared new-password
 * rules (min 10 chars, max 72 bytes). A wrong current password is
 * 403, not 401: the session is still good. On success every OTHER
 * session is revoked (the bearer session making this call stays
 * alive) and every trusted device is un-trusted, exactly like web —
 * the next sign-in everywhere needs an emailed code.
 */
export async function changePasswordResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const parsed = changePasswordSchema.safeParse(await readJson(request));
  if (!parsed.success) return invalidBody("currentPassword and newPassword");
  const { currentPassword, newPassword } = parsed.data;
  if (await checkSettingsPwLockout(me.email)) {
    return apiError(429, "too_many_attempts", FLASH_MESSAGES.too_many_attempts);
  }
  const ok = await verifyPassword(currentPassword, me.passwordHash);
  await recordAttempt("settings_pw", me.email, clientIp(request.headers), ok);
  if (!ok) return apiError(403, "current_password_wrong", FLASH_MESSAGES.current_password_wrong);
  const pwError = validateNewPassword(newPassword);
  if (pwError) {
    return apiError(400, pwError.includes("too long") ? "password_too_long" : "password_too_short", pwError);
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.user.update({ where: { id: me.id }, data: { passwordHash } });
  const token = bearerToken(request.headers);
  await prisma.session.deleteMany({
    where: { userId: me.id, ...(token ? { NOT: { tokenHash: hashToken(token) } } : {}) },
  });
  await prisma.trustedDevice.deleteMany({ where: { userId: me.id } });
  await passwordWasChanged(me);
  return apiJson({ status: "password_changed" });
}

// --------------------------------------------------------- trusted devices

/**
 * GET /api/v1/trusted-devices — the signed-in user's trusted devices,
 * newest-seen first, same evidence the web Settings list shows
 * (label, location, IP, last seen) plus expiry. The stored token hash
 * never leaves the server. Send the device token the app kept at
 * sign-in as `X-Device-Token` and the matching row is flagged
 * `isCurrent`; without it every row reports false.
 */
export async function trustedDevicesResponse(request: Request): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const rows = await prisma.trustedDevice.findMany({
    where: { userId: me.id },
    orderBy: { lastSeenAt: "desc" },
  });
  const presented = request.headers.get("x-device-token");
  const presentedHash = presented ? hashDeviceToken(presented) : null;
  const now = Date.now();
  return apiJson({
    trustedDevices: rows.map((d) => ({
      id: d.id,
      label: describeDevice(d.userAgent),
      userAgent: d.userAgent,
      ipAddress: d.ipAddress,
      city: d.city,
      region: d.region,
      country: d.country,
      location: locationLabel({ city: d.city, region: d.region, country: d.country }),
      isCurrent: presentedHash !== null && d.tokenHash === presentedHash,
      expired: d.expiresAt.getTime() <= now,
      createdAt: d.createdAt.toISOString(),
      lastSeenAt: d.lastSeenAt.toISOString(),
      expiresAt: d.expiresAt.toISOString(),
    })),
  });
}

/** DELETE /api/v1/trusted-devices/:id — forget one device; its next
 *  sign-in needs an emailed code. Owner-scoped: another user's id is
 *  a plain 404. The current session is NOT ended (same as web). */
export async function deleteTrustedDeviceResponse(request: Request, id: string): Promise<Response> {
  const me = await bearerOr401(request.headers);
  if (isResponse(me)) return me;
  const removed = await prisma.trustedDevice.deleteMany({ where: { id, userId: me.id } });
  if (removed.count !== 1) return apiError(404, "trusted_device_not_found", "Trusted device not found.");
  return apiJson({ deleted: true });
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
      paidExpenses: { where: openTo(me.id), include: { splits: true } },
      splits: { where: { expense: openTo(me.id) }, include: { expense: true } },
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
  const user = await prisma.user.update({
    where: { id: token.userId },
    data: { passwordHash, emailVerifiedAt: new Date(), isPlaceholder: false, ...(chosenName ? { name: chosenName } : {}) },
  });
  await prisma.session.deleteMany({ where: { userId: token.userId } });
  await prisma.trustedDevice.deleteMany({ where: { userId: token.userId } });
  await prisma.loginChallenge.deleteMany({ where: { userId: token.userId, usedAt: null } });
  if (!firstPassword) await passwordWasChanged(user);
  return apiJson({ status: "password_updated" });
}
