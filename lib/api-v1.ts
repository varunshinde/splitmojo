import { z } from "zod";
import { resolveSessionUser, type User } from "./auth";
import { dashboardTotals, myNet, pairwiseNets } from "./balances";
import { settleQueue } from "./balance-viz";
import { expenseToCurrency, settlementToCurrency } from "./convert";
import { SUPPORTED_CURRENCIES } from "./currency";
import {
  getFriendRequests,
  getFriends,
  getGroupInvitations,
  getMyExpenses,
  getMyGroups,
  getMySettlements,
} from "./data";

// Mobile API v1 shared helpers.
//
// Money: every amount in an API payload is an integer number of minor
// units in the currency named beside it (`currency` at the top level
// for dashboard figures, `baseCurrency` per group) — cents for USD,
// whole yen for JPY, fils for KWD (#185). The bootstrap payload carries
// the full currency registry (code, name, symbol, decimals) so clients
// never hardcode the list or assume two decimals. That matches storage
// — the ledger is integer minor units end to end — so no conversion or
// rounding happens at this boundary beyond the same display-currency
// conversion the web dashboard already performs.
//
// Errors: one shape everywhere, { error: { code, message } }, with a
// stable machine-readable `code` the app switches on. Some responses
// add a sibling field (for example `challenge`) beside `error`.

export function apiError(status: number, code: string, message: string, extra?: Record<string, unknown>): Response {
  return Response.json(
    { error: { code, message }, ...extra },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function apiJson(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
}

export const unauthorized = () => apiError(401, "unauthorized", "Sign in to continue.");

/** Raw bearer token from an Authorization header, or null. */
export function bearerToken(headersList: { get(name: string): string | null }): string | null {
  const raw = headersList.get("authorization");
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1].trim() : null;
}

/** Bearer twin of the cookie resolver: same session table, same
 *  30-day absolute / 7-day idle expiry, same placeholder guard. */
export async function requireBearerUser(
  headersList: { get(name: string): string | null },
): Promise<User | null> {
  return resolveSessionUser(bearerToken(headersList));
}

/** The OWN-profile shape endpoints return to the session user.
 *  Never includes password material, admin flags, or geo stamps.
 *  #217 payment handles appear here only because every caller is
 *  the account owner; they must never be added to friend/group
 *  payloads. */
export function publicProfile(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    defaultCurrency: user.defaultCurrency,
    // #126: offer paying in another currency when settling up.
    liveCurrencyConversion: user.liveCurrencyConversion,
    isPro: user.isPro,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
    paymentHandles: {
      venmo: user.venmoHandle,
      cashApp: user.cashAppHandle,
      paypal: user.paypalHandle,
      zelle: user.zelleHandle,
    },
  };
}

export const loginBodySchema = z.object({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(1024),
  // Optional trusted-device token the app kept in secure storage after
  // a previous device-code verification. Absent or unrecognized means
  // the device gate runs and a code is emailed, exactly like a new
  // browser on the web.
  deviceToken: z.string().min(1).max(512).optional(),
});

/** What changed hands when a payment was made in another currency (#126).
 *  The ledger amount beside it is what clears the balance. */
export const paidShape = (s: { paidCurrency: string | null; paidAmountInCents: number | null }) => ({
  paidCurrency: s.paidCurrency,
  paidAmountCents: s.paidAmountInCents,
});

interface PersonLike {
  id: string;
  name: string;
  email: string;
  isPlaceholder: boolean;
}

export const person = (u: PersonLike) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  isPlaceholder: u.isPlaceholder,
});

/**
 * Build the bootstrap payload from already-fetched rows. Pure, so the
 * shape and the totals reconciliation are unit-testable without a
 * database. Mirrors the web dashboard: pairwise nets and totals in the
 * viewer's default currency, group nets in each group's base currency,
 * needs-attention = the top of the same settle queue (limit 3).
 */
export function buildBootstrap(input: {
  me: User;
  expensesRaw: Awaited<ReturnType<typeof getMyExpenses>>;
  settlementsRaw: Awaited<ReturnType<typeof getMySettlements>>;
  groups: Awaited<ReturnType<typeof getMyGroups>>;
  invitations: Awaited<ReturnType<typeof getGroupInvitations>>;
  friendRequests: Awaited<ReturnType<typeof getFriendRequests>>;
  friends: Awaited<ReturnType<typeof getFriends>>;
}) {
  const { me } = input;
  const currency = me.defaultCurrency;
  const expenses = input.expensesRaw.map((e) => expenseToCurrency(e, currency));
  const settlements = input.settlementsRaw.map((s) => settlementToCurrency(s, currency));
  const nets = pairwiseNets(me.id, expenses, settlements);
  const totals = dashboardTotals(nets);

  const userById = new Map<string, PersonLike>();
  for (const e of input.expensesRaw) {
    userById.set(e.paidBy.id, e.paidBy);
    for (const s of e.splits) userById.set(s.user.id, s.user);
  }
  for (const s of input.settlementsRaw) {
    userById.set(s.fromUser.id, s.fromUser);
    userById.set(s.toUser.id, s.toUser);
  }
  for (const f of input.friends) userById.set(f.id, f);

  const balances = [...nets.entries()]
    .map(([userId, netCents]) => ({ userId, netCents }))
    .sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents))
    .flatMap(({ userId, netCents }) => {
      const u = userById.get(userId);
      return u ? [{ ...person(u), netCents }] : [];
    });

  return {
    user: publicProfile(me),
    currency,
    currencies: SUPPORTED_CURRENCIES.map((c) => ({
      code: c.code, name: c.name, symbol: c.symbol.trim(), decimals: c.decimals,
    })),
    totals: {
      netCents: totals.total,
      youOweCents: totals.youOwe,
      youAreOwedCents: totals.youAreOwed,
    },
    // Accepted friends, settled ones included at zero so the app can
    // render the full list from this one response.
    friends: input.friends.map((f) => ({ ...person(f), netCents: nets.get(f.id) ?? 0 })),
    // Every counterparty with a nonzero net, friends or not (pending
    // people and group participants included), largest first. The sum
    // of netCents here equals totals.netCents.
    balances,
    groups: input.groups.map((group) => ({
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
    })),
    pending: {
      friendRequestsIncoming: input.friendRequests.incoming.map(person),
      friendRequestsOutgoing: input.friendRequests.outgoing.map(person),
      groupInvitations: input.invitations.map(({ group, invitedById, invitedByName }) => ({
        groupId: group.id,
        groupName: group.name,
        baseCurrency: group.baseCurrency,
        invitedById,
        invitedByName,
      })),
    },
    needsAttention: settleQueue(balances, 3).map((row) => ({
      userId: row.id,
      name: row.name,
      netCents: row.netCents,
      direction: row.netCents < 0 ? "you_pay" : "they_pay",
    })),
  };
}

/** One round trip for app launch: everything the dashboard shows. */
export async function fetchBootstrap(me: User) {
  const [expensesRaw, settlementsRaw, groups, invitations, friendRequests, friends] = await Promise.all([
    getMyExpenses(me.id),
    getMySettlements(me.id),
    getMyGroups(me.id),
    getGroupInvitations(me.id),
    getFriendRequests(me.id),
    getFriends(me.id),
  ]);
  return buildBootstrap({ me, expensesRaw, settlementsRaw, groups, invitations, friendRequests, friends });
}
