import { z } from "zod";
import { apiError, apiJson } from "./api-v1";
import type { User } from "./auth";
import { prisma } from "./db";
import { pushSendingEnabled } from "./push";
import { validTimeZone } from "./viewer-time";

// Mobile API v1: which pushes the signed-in user wants. Security alerts
// are always on, so they are not part of the payload.

const DEFAULTS = { friends: true, payments: true, expenses: true, monthly: true };

const patchSchema = z
  .object({
    friends: z.boolean().optional(),
    payments: z.boolean().optional(),
    expenses: z.boolean().optional(),
    monthly: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0);

const muteSchema = z.object({ muted: z.boolean() }).strict();

export async function notificationSettings(me: User): Promise<Response> {
  const [pref, mutes] = await Promise.all([
    prisma.notificationPreference.findUnique({ where: { userId: me.id } }),
    prisma.notificationGroupMute.findMany({ where: { userId: me.id }, select: { groupId: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const { friends, payments, expenses, monthly } = pref ?? DEFAULTS;
  return apiJson({
    // False until the server is set up to send: the app hides the
    // switches rather than offer ones that do nothing.
    available: pushSendingEnabled(),
    friends,
    payments,
    expenses,
    monthly,
    mutedGroupIds: mutes.map((m) => m.groupId),
  });
}

export async function patchNotificationSettings(me: User, request: Request): Promise<Response> {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return apiError(400, "invalid_request", "Send a JSON body with friends, payments, expenses or monthly set to true or false.");
  }
  await prisma.notificationPreference.upsert({
    where: { userId: me.id },
    create: { userId: me.id, ...parsed.data },
    update: parsed.data,
  });
  return notificationSettings(me);
}

/** Mute or unmute one group's expense and member updates. Payments waiting
 *  for an answer still come through. */
export async function setGroupMute(me: User, groupId: string, request: Request): Promise<Response> {
  const parsed = muteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Send a JSON body with muted set to true or false.");
  const membership = await prisma.groupMember.findUnique({ where: { userId_groupId: { userId: me.id, groupId } } });
  if (membership?.status !== "MEMBER") return apiError(404, "group_not_found", "Group not found.");
  if (parsed.data.muted) {
    await prisma.notificationGroupMute.upsert({
      where: { userId_groupId: { userId: me.id, groupId } },
      create: { userId: me.id, groupId },
      update: {},
    });
  } else {
    await prisma.notificationGroupMute.deleteMany({ where: { userId: me.id, groupId } });
  }
  return apiJson({ groupId, muted: parsed.data.muted });
}

/** Keep the zone the app reported (X-Time-Zone) for quiet hours. */
export async function rememberTimeZone(userId: string, header: string | null): Promise<void> {
  const timeZone = validTimeZone(header);
  if (!timeZone) return;
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, timeZone },
    update: { timeZone },
  });
}
