import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getCurrentUser, type User } from "./auth";
import { prisma } from "./db";
import { clientIp } from "./ratelimit";

/**
 * Admin access control + audit trail for the /admin panel.
 *
 * Access model: a boolean `isAdmin` flag on the user row (granted manually,
 * e.g. by the site owner in the database). There is no separate admin login —
 * an admin signs in with their normal account and the flag unlocks /admin.
 * Suspended admins lose access immediately (a suspension must be able to
 * cut off a compromised admin account too).
 */

export async function getAdminUser(): Promise<User | null> {
  const user = await getCurrentUser().catch(() => null);
  return user && user.isAdmin && !user.isSuspended ? user : null;
}

/**
 * Gate for admin pages AND every admin server action. Non-admins get a 404
 * so the panel's existence is not advertised. The layout gate alone is not
 * a security boundary — each action calls this itself.
 */
export async function requireAdmin(): Promise<User> {
  const admin = await getAdminUser();
  if (!admin) notFound();
  return admin;
}

/**
 * Append one row to the admin audit trail (AdminAuditLog). Best-effort by
 * design: the action has already happened by the time this runs, so an
 * audit-write failure must not crash the admin's request — but the row is
 * written synchronously before the action's redirect in every caller, so
 * in practice the trail is complete unless the database itself is down.
 */
export async function auditAdminAction(
  admin: User,
  action: string,
  targetType: string,
  targetId: string | null,
  details?: Record<string, unknown>,
): Promise<void> {
  let ip: string | null = null;
  try {
    ip = clientIp(await headers());
  } catch {
    // Outside a request scope (tests, scripts) — the row still records.
  }
  await prisma.adminAuditLog
    .create({
      data: {
        adminId: admin.id,
        action,
        targetType,
        targetId,
        details: details ? (details as object) : undefined,
        ip,
      },
    })
    .catch(() => {});
}
