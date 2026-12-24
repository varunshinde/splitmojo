import { prisma } from "./db";
import type { User } from "./auth";
import { verifyPassword } from "./auth-utils";
import { forgetNotifications } from "./notifications";
import { checkSettingsPwLockout, recordAttempt } from "./ratelimit";

// Self-service account deletion (F12), shared by the web Settings form
// and DELETE /api/v1/me so the rules cannot drift. Callers resolve the
// signed-in user and the client IP, then translate the result into a
// redirect or a JSON response; everything else happens here.

export type AccountDeletionResult =
  | { deleted: true }
  | { deleted: false; code: "too_many_attempts" | "current_password_wrong" };

/** Delete the signed-in account after re-checking its password. The row
 *  is tombstoned rather than hard-deleted: expenses this user paid for
 *  are part of OTHER users' ledgers (Expense.paidBy has no cascade), so
 *  the record stays as an anonymized "Deleted user" while identity,
 *  credentials, sessions, trusted devices, push tokens and pending
 *  challenges are wiped. The account can never be logged into again,
 *  and the email address is freed. Open balances do not block deletion. */
export async function deleteOwnAccount(user: User, currentPassword: string, ip: string): Promise<AccountDeletionResult> {
  // R8: same throttle as change-password — deletion is the most
  // destructive guess target in Settings.
  if (await checkSettingsPwLockout(user.email)) return { deleted: false, code: "too_many_attempts" };
  const pwOk = !!user.passwordHash && (await verifyPassword(currentPassword, user.passwordHash));
  await recordAttempt("settings_pw", user.email, ip, pwOk);
  if (!pwOk) return { deleted: false, code: "current_password_wrong" };

  await prisma.trustedDevice.deleteMany({ where: { userId: user.id } });
  await prisma.loginChallenge.deleteMany({ where: { userId: user.id } });
  await prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } });
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
  // The row survives, so the cascade never fires: a deleted account's
  // phones must be unregistered explicitly (PRIVACY.md promises this).
  await prisma.pushToken.deleteMany({ where: { userId: user.id } });
  await forgetNotifications(user.id);
  await prisma.session.deleteMany({ where: { userId: user.id } });
  // R1: NO global find-and-replace of the user's name in activity text —
  // the old scrub rewrote OTHER people's messages across the whole
  // database whenever the name appeared as a substring ("Al" inside
  // "also", a user literally named "voided by"). Activity written since
  // R1 stores ids, not names, and renders from the tombstoned row, so
  // the leaver reads as "Deleted user" everywhere automatically. For
  // legacy rows, neutralize only the messages the leaver AUTHORED
  // (their own text can name other people); everyone else's records of
  // shared history are their own and stay untouched.
  await prisma.activity.updateMany({
    where: { userId: user.id },
    data: { message: "Activity by a deleted user" },
  }).catch(() => {});
  await prisma.loginAttempt.deleteMany({ where: { email: user.email } }).catch(() => {});
  await prisma.user.update({
    where: { id: user.id },
    data: {
      name: "Deleted user",
      email: `deleted-${user.id}@deleted.splitmojo.invalid`,
      // #217: payment handles are personal identifiers — wiped with
      // the rest of the identity on anonymization.
      venmoHandle: null,
      cashAppHandle: null,
      paypalHandle: null,
      zelleHandle: null,
      passwordHash: null,
      emailVerifiedAt: null,
      isPlaceholder: true,
    },
  });
  return { deleted: true };
}
