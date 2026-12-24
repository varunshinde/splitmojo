import { prisma } from "@/lib/db";
import { mintSession } from "@/lib/auth";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/auth-utils";
import { normalizeEmail } from "@/lib/friends";
import {
  checkEmailSendIpThrottle,
  checkEmailSendThrottle,
  checkLoginEmailBackstop,
  checkLoginIpThrottle,
  checkLoginLockout,
  clientIp,
  recordAttempt,
} from "@/lib/ratelimit";
import {
  describeDevice,
  deviceTrustExpiry,
  generateLoginCode,
  hashDeviceToken,
  hashLoginCode,
  locationChanged,
  locationLabel,
  parseGeo,
  LOGIN_CODE_TTL_MS,
} from "@/lib/device";
import { deviceCodeEmailHtml, newSigninAlertEmailHtml, sendEmail, type SigninContext } from "@/lib/mail";
import { notifySignIn } from "@/lib/notifications";
import { apiError, apiJson, loginBodySchema, publicProfile } from "@/lib/api-v1";
import { reportAuthFailure } from "@/lib/report-error";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/login — mobile twin of the web login action, with
 * identical semantics in identical order:
 *
 * 1. Per-IP throttle, per-(email, IP) lockout, per-email backstop —
 *    all answered with one distinct 429 too_many_attempts error
 *    (#143): truthful that the password was not checked, without
 *    revealing which limit tripped or whether the account exists.
 *    A user-lookup infrastructure failure is a 503
 *    service_unavailable, never masked as invalid credentials.
 * 2. Password verification (dummy-hash compare for unknown or
 *    placeholder accounts, so timing reveals nothing).
 * 3. Unverified / suspended revealed only after the password verifies.
 * 4. Device gate: a recognized trusted-device token proceeds (with a
 *    new-location alert email when the location changed); anything
 *    else gets NO token — a 6-digit code is emailed and a structured
 *    device_challenge_required response carries the challenge id for
 *    the verification step.
 *
 * On success the raw session token is returned exactly once; only its
 * hash is stored. The app keeps it in platform secure storage.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = loginBodySchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "invalid_request", "Send a JSON body with email and password.");
  }
  const email = normalizeEmail(parsed.data.email);
  const { password, deviceToken } = parsed.data;
  const ip = clientIp(request.headers);
  const invalid = () => apiError(401, "invalid_credentials", "Email or password is incorrect.");

  const throttled = () =>
    apiError(429, "too_many_attempts", "Too many sign-in attempts. Please wait a while and try again. Your password wasn't checked.");
  // Throttled attempts are not recorded, so they cannot keep
  // refreshing the window that is blocking the user (#143).
  if (await checkLoginIpThrottle(ip)) return throttled();
  if (await checkLoginLockout(email, ip)) return throttled();
  if (await checkLoginEmailBackstop(email)) return throttled();

  let user;
  try {
    user = await prisma.user.findUnique({ where: { email } });
  } catch (error) {
    reportAuthFailure("login_lookup", error);
    return apiError(503, "service_unavailable", "Sign-in hit a problem on our side, so your password wasn't checked. Please try again in a few minutes.");
  }
  const ok = user && !user.isPlaceholder && user.passwordHash
    ? await verifyPassword(password, user.passwordHash)
    : await verifyPassword(password, DUMMY_PASSWORD_HASH).then(() => false);
  if (!user || !ok) {
    await recordAttempt("login", email, ip, false);
    return invalid();
  }
  if (!user.emailVerifiedAt) {
    return apiError(403, "email_unverified", "Verify your email before signing in.");
  }
  if (user.isSuspended) {
    return apiError(403, "account_suspended", "This account is suspended.");
  }
  await recordAttempt("login", email, ip, true); // success clears the failure counter

  const ua = request.headers.get("user-agent") ?? "";
  const geo = parseGeo(request.headers);
  const signinContext: SigninContext = {
    deviceLabel: describeDevice(ua),
    location: locationLabel(geo),
    ip,
    when: new Date().toUTCString(),
  };

  const trusted = deviceToken
    ? await prisma.trustedDevice
        .findUnique({ where: { tokenHash: hashDeviceToken(deviceToken) } })
        .then((d) => (d && d.userId === user.id && d.expiresAt > new Date() ? d : null))
        .catch(() => null)
    : null;

  if (trusted) {
    const prev = { city: trusted.city, region: trusted.region, country: trusted.country };
    await prisma.trustedDevice.update({
      where: { id: trusted.id },
      data: {
        lastSeenAt: new Date(),
        expiresAt: deviceTrustExpiry(),
        ipAddress: ip,
        city: geo.city,
        region: geo.region,
        country: geo.country,
      },
    }).catch(() => {});
    if (locationChanged(prev, geo)) {
      await sendEmail({
        to: user.email,
        subject: "SplitMojo sign-in from a new location",
        html: newSigninAlertEmailHtml("location", signinContext),
      }).catch(() => {});
      await notifySignIn(user.id, "new_location");
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginCity: geo.city, lastLoginRegion: geo.region, lastLoginCountry: geo.country, lastLoginAt: new Date() },
    }).catch(() => {});
    const { token, expiresAt } = await mintSession(user.id);
    return apiJson({ token, tokenType: "Bearer", expiresAt: expiresAt.toISOString(), user: publicProfile(user) });
  }

  // Untrusted device: no token yet. Same code-send caps as the web.
  if ((await checkEmailSendThrottle("device_code", email)) || (await checkEmailSendIpThrottle("device_code", ip))) {
    return apiError(429, "code_throttled", "Too many sign-in codes requested. Try again later.");
  }
  await prisma.loginChallenge.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
  const code = generateLoginCode();
  const challenge = await prisma.loginChallenge.create({
    data: {
      userId: user.id,
      codeHash: hashLoginCode(code),
      userAgent: ua.slice(0, 300),
      ipAddress: ip,
      city: geo.city,
      region: geo.region,
      country: geo.country,
      expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS),
    },
  });
  const sent = await sendEmail({
    to: user.email,
    subject: "Your SplitMojo sign-in code",
    html: deviceCodeEmailHtml(code, signinContext),
  });
  if (!sent.ok) {
    return apiError(503, "code_send_failed", "Could not send the sign-in code. Try again.");
  }
  await recordAttempt("device_code", email, ip, true);
  return apiError(
    401,
    "device_challenge_required",
    "Enter the 6-digit code emailed to you to finish signing in on this device.",
    { challenge: { id: challenge.id, expiresAt: challenge.expiresAt.toISOString() } },
  );
}
