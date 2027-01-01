import { prisma } from "./db";

// Nightly housekeeping that keeps bot/bogus data from filling the
// database. Invoked by the Vercel cron route (/api/cron/cleanup) and by
// the admin panel's "run cleanup now" action. Every rule is
// conservative: anything with real activity is untouchable.
//
// - Unclaimed signups: accounts created via /signup that never set a
//   password and never verified their email, older than 7 days, with no
//   friendships, group memberships, expenses, or splits. Invite
//   placeholders are NOT touched here — they belong to someone's
//   friendship/group and are that user's data, not bot data.
// - LoginAttempt rows older than 90 days (rate limiting only needs
//   recent windows; these rows otherwise grow without bound).
// - Expired sessions, used/expired email tokens, and expired login
//   challenges — dead rows with no future use.
// - Idempotency records older than 90 days (#347): far beyond any
//   retry window, and one row per keyed create would otherwise grow
//   without bound.
export interface CleanupResult {
  unclaimedSignupsDeleted: number;
  loginAttemptsPruned: number;
  sessionsPruned: number;
  tokensPruned: number;
  challengesPruned: number;
  idempotencyRecordsPruned: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function runCleanup(now = new Date()): Promise<CleanupResult> {
  const unclaimedCutoff = new Date(now.getTime() - 7 * DAY_MS);
  const candidates = await prisma.user.findMany({
    where: {
      passwordHash: null,
      isPlaceholder: false,
      emailVerifiedAt: null,
      createdAt: { lt: unclaimedCutoff },
    },
    select: {
      id: true,
      _count: {
        select: {
          friendshipsAsA: true, friendshipsAsB: true, memberships: true,
          paidExpenses: true, splits: true,
        },
      },
    },
  });
  const deletable = candidates.filter((u) => {
    const c = u._count;
    return c.friendshipsAsA + c.friendshipsAsB + c.memberships + c.paidExpenses + c.splits === 0;
  });
  let unclaimedSignupsDeleted = 0;
  for (const u of deletable) {
    // Tokens/sessions/challenges cascade with the user row.
    await prisma.user.delete({ where: { id: u.id } });
    unclaimedSignupsDeleted += 1;
  }

  const attemptsCutoff = new Date(now.getTime() - 90 * DAY_MS);
  const { count: loginAttemptsPruned } = await prisma.loginAttempt.deleteMany({
    where: { createdAt: { lt: attemptsCutoff } },
  });
  const { count: sessionsPruned } = await prisma.session.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  const tokenOld = new Date(now.getTime() - 30 * DAY_MS);
  const v = await prisma.emailVerificationToken.deleteMany({
    where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: tokenOld } }] },
  });
  const r = await prisma.passwordResetToken.deleteMany({
    where: { OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: tokenOld } }] },
  });
  const { count: challengesPruned } = await prisma.loginChallenge.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  const { count: idempotencyRecordsPruned } = await prisma.idempotencyRecord.deleteMany({
    where: { createdAt: { lt: attemptsCutoff } },
  });
  return {
    unclaimedSignupsDeleted,
    loginAttemptsPruned,
    sessionsPruned,
    tokensPruned: v.count + r.count,
    challengesPruned,
    idempotencyRecordsPruned,
  };
}

/** How many unclaimed bot-like signups are currently sitting in the DB
 *  (for the admin overview counter). Same shape as the cleanup rule but
 *  without the 7-day age requirement — this is the live backlog. */
export async function countUnclaimedSignups(): Promise<number> {
  const rows = await prisma.user.findMany({
    where: { passwordHash: null, isPlaceholder: false, emailVerifiedAt: null },
    select: {
      _count: {
        select: {
          friendshipsAsA: true, friendshipsAsB: true, memberships: true,
          paidExpenses: true, splits: true,
        },
      },
    },
  });
  return rows.filter((u) => {
    const c = u._count;
    return c.friendshipsAsA + c.friendshipsAsB + c.memberships + c.paidExpenses + c.splits === 0;
  }).length;
}
