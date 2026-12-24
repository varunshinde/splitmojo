import { z } from "zod";
import { prisma } from "@/lib/db";
import { mintSession } from "@/lib/auth";
import {
  LOGIN_CODE_MAX_ATTEMPTS,
  challengeState,
  describeDevice,
  deviceTrustExpiry,
  generateDeviceToken,
  hashDeviceToken,
  locationLabel,
  loginCodeMatches,
} from "@/lib/device";
import { newSigninAlertEmailHtml, sendEmail, type SigninContext } from "@/lib/mail";
import { notifySignIn } from "@/lib/notifications";
import { apiError, apiJson, publicProfile } from "@/lib/api-v1";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  challengeId: z.string().min(1).max(64),
  code: z.string().trim().regex(/^\d{6}$/),
  // The web form has an unchecked "trust this device" checkbox; the app
  // keeps the token in platform secure storage, so trust defaults on
  // here and the app opts out explicitly with trust:false.
  trust: z.boolean().optional(),
});

/**
 * POST /api/v1/auth/verify-device — second step of a new-device mobile
 * sign-in, mirroring the web verify-device action step for step:
 *
 * - The challenge id from the login response identifies the pending
 *   sign-in (the web flow carries it in an httpOnly cookie instead).
 * - The attempt is claimed atomically before comparing, so parallel
 *   guesses cannot walk past the attempt cap.
 * - Missing / used / expired / locked challenges are indistinguishable
 *   (one code_invalid error, like the web's single expired message);
 *   a wrong code on a live challenge is code_mismatch, also like web.
 * - The code is single-use. On success the device becomes trusted
 *   (unless trust:false), a "new device" alert email is sent, the
 *   sign-in location is stamped, and a bearer session is minted.
 *
 * There is deliberately no resend endpoint: the web flow has none —
 * "log in again" requests a fresh code under the same send caps.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "invalid_request", "Send a JSON body with challengeId and the 6-digit code.");
  }
  const { challengeId, code } = parsed.data;
  const trust = parsed.data.trust !== false;
  const invalid = () =>
    apiError(401, "code_invalid", "That sign-in code is no longer valid. Log in again to request a new one.");

  const challenge = await prisma.loginChallenge
    .findUnique({ where: { id: challengeId }, include: { user: true } })
    .catch(() => null);
  if (!challenge || challengeState(challenge) === "missing" || challenge.usedAt) {
    return invalid();
  }
  // Claim the attempt ATOMICALLY before comparing — only the request
  // that increments within the cap and before expiry proceeds.
  const claimed = await prisma.loginChallenge.updateMany({
    where: { id: challenge.id, usedAt: null, attempts: { lt: LOGIN_CODE_MAX_ATTEMPTS }, expiresAt: { gt: new Date() } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count !== 1) return invalid();
  if (!loginCodeMatches(code, challenge.codeHash)) {
    return apiError(401, "code_mismatch", "That code does not match. Check the email and try again.");
  }
  const consumed = await prisma.loginChallenge.updateMany({
    where: { id: challenge.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) return invalid();

  let deviceToken: string | null = null;
  if (trust) {
    // Fresh random device token; the database stores only its hash.
    // Same 90-day sliding server-side expiry as web trust rows. (The
    // web per-account cap is on cookie entries, not trust rows, so
    // there is no row cap to mirror.)
    deviceToken = generateDeviceToken();
    await prisma.trustedDevice.create({
      data: {
        userId: challenge.userId,
        tokenHash: hashDeviceToken(deviceToken),
        userAgent: challenge.userAgent,
        ipAddress: challenge.ipAddress,
        city: challenge.city,
        region: challenge.region,
        country: challenge.country,
        expiresAt: deviceTrustExpiry(),
      },
    });
  }
  const geo = { city: challenge.city, region: challenge.region, country: challenge.country };
  const signinContext: SigninContext = {
    deviceLabel: describeDevice(challenge.userAgent),
    location: locationLabel(geo),
    ip: challenge.ipAddress,
    when: new Date().toUTCString(),
  };
  await sendEmail({
    to: challenge.user.email,
    subject: "New device signed in to SplitMojo",
    html: newSigninAlertEmailHtml("device", signinContext),
  }).catch(() => {});
  await notifySignIn(challenge.userId, "new_device");
  await prisma.user
    .update({
      where: { id: challenge.userId },
      data: { lastLoginCity: geo.city, lastLoginRegion: geo.region, lastLoginCountry: geo.country, lastLoginAt: new Date() },
    })
    .catch(() => {});
  const { token, expiresAt } = await mintSession(challenge.userId);
  return apiJson({
    token,
    tokenType: "Bearer",
    expiresAt: expiresAt.toISOString(),
    deviceToken,
    user: publicProfile(challenge.user),
  });
}
