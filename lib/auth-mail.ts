import { prisma } from "@/lib/db";
import { generateSessionToken, hashToken } from "@/lib/auth-utils";
import { issueVerificationToken } from "@/lib/email-tokens";
import { getAppUrl, resetEmailHtml, sendEmail, verificationEmailHtml } from "@/lib/mail";
import { RESET_TTL_MS, tokenExpiry } from "@/lib/tokens";

/**
 * Account email helpers (#330). These live in a server-only lib module,
 * NOT in a "use server" file: every exported async function in a
 * "use server" file is a remotely callable server action, so exporting
 * these from app/auth-actions.ts let an unauthenticated caller who knew
 * an action ID send a password-reset/setup link for any userId to a
 * caller-chosen email.
 *
 * The destination is never a parameter: each helper looks the account
 * up by id and sends only to that account's own stored email. Callers
 * (form actions, admin actions) keep their own throttles and generic
 * responses; these helpers only mint the token and send the mail.
 */

/** Issue a fresh verification token (invalidating prior unused ones) and
 *  email the link to the account's own address. Returns the send result
 *  so callers can surface outages. */
export async function sendVerificationEmail(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { ok: false as const, error: "account not found" };
  const raw = await issueVerificationToken(userId);
  const link = `${getAppUrl()}/verify-email?token=${raw}`;
  return sendEmail({ to: user.email, subject: "Verify your SplitMojo email", html: verificationEmailHtml(link) });
}

/** Issue a fresh password-reset token (invalidating prior unused ones)
 *  and email the link to the account's own address. */
export async function sendResetEmail(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { ok: false as const, error: "account not found" };
  await prisma.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
  const raw = generateSessionToken();
  await prisma.passwordResetToken.create({
    data: { tokenHash: hashToken(raw), userId, expiresAt: tokenExpiry(RESET_TTL_MS) },
  });
  const link = `${getAppUrl()}/reset-password?token=${raw}`;
  return sendEmail({ to: user.email, subject: "Reset your SplitMojo password", html: resetEmailHtml(link) });
}
