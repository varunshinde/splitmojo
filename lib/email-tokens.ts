import { prisma } from "@/lib/db";
import { generateSessionToken, hashToken } from "@/lib/auth-utils";
import { tokenExpiry, VERIFICATION_TTL_MS } from "@/lib/tokens";

/**
 * Issue a fresh email-verification (account setup) token for a user and
 * return the RAW token — only its SHA-256 hash is stored.
 *
 * Issuing a token invalidates every earlier unused one for the same user,
 * so at most ONE live setup link exists per account at any time: the link
 * in the newest email is the only one that works. Setup links are used by
 * signup, by resend, and by friend/group invitations to people who do not
 * have an account yet — all of them share this single-active rule.
 */
export async function issueVerificationToken(userId: string): Promise<string> {
  await prisma.emailVerificationToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() },
  });
  const raw = generateSessionToken();
  await prisma.emailVerificationToken.create({
    data: { tokenHash: hashToken(raw), userId, expiresAt: tokenExpiry(VERIFICATION_TTL_MS) },
  });
  return raw;
}
