import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "./generated/prisma/client";
import { prisma } from "./db";
import { generateSessionToken, hashToken, isSessionDead, sessionExpiry, shouldTouchLastSeen } from "./auth-utils";

export const SESSION_COOKIE = "session";
export type { User };

/** Mint a fresh DB session and return the raw token exactly once. Only
 *  its SHA-256 hash is stored. The web flow puts the token in an
 *  httpOnly cookie; the mobile API returns it to the app, which keeps
 *  it in platform secure storage. Same table, same expiry either way. */
export async function mintSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const expiresAt = sessionExpiry();
  await prisma.session.create({
    data: { tokenHash: hashToken(token), userId, expiresAt },
  });
  return { token, expiresAt };
}

/** Create a DB session for the user and set the httpOnly cookie. */
export async function createSession(userId: string): Promise<void> {
  const { token } = await mintSession(userId);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
}

/** Resolve a raw session token to a user, or null. Dead sessions
 *  (absolute 30-day expiry or 7-day idle expiry) are deleted lazily.
 *  lastSeenAt is refreshed on use, throttled to one write per hour.
 *  Placeholder users have no sessions (they cannot log in until claimed),
 *  but the isPlaceholder guard is belt-and-braces. Shared by the cookie
 *  resolver below and the mobile API bearer resolver, so both surfaces
 *  enforce identical session semantics. */
export async function resolveSessionUser(token: string | null | undefined): Promise<User | null> {
  if (!token) return null;
  const session = await prisma.session
    .findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } })
    .catch(() => null);
  if (!session) return null;
  if (isSessionDead(session)) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (session.user.isPlaceholder) return null;
  // #333: suspension is a hard cutoff at the session layer too, not only
  // at login/admin-suspend. A session minted in a race with suspension
  // (or left by any path that suspends without revoking) must not keep
  // authenticating on web or API until expiry.
  if (session.user.isSuspended) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (shouldTouchLastSeen(session.lastSeenAt)) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return session.user;
}

/** Resolve the current session cookie to a user, or null.
 *  Request-scoped cache() (#157): the root layout and every page both
 *  resolve the session; without dedupe that is two identical session
 *  queries before any page data loads. Per-request only, so a later
 *  request always re-reads the session row. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  return resolveSessionUser((await cookies()).get(SESSION_COOKIE)?.value);
});

/** For pages/actions that require login: redirects to /login when absent. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Delete the session a raw token points at (mobile logout). */
export async function destroySessionByToken(token: string | null | undefined): Promise<void> {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } }).catch(() => {});
}

/** Delete the current session (server-side) and clear the cookie. */
export async function destroySession(): Promise<void> {
  const store = await cookies();
  await destroySessionByToken(store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
}
