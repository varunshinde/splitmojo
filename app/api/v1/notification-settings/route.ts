import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { notificationSettings, patchNotificationSettings } from "@/lib/api-v1-notifications";

export const dynamic = "force-dynamic";

/** GET /api/v1/notification-settings — which pushes the user wants. */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return notificationSettings(user);
}

/** PATCH /api/v1/notification-settings — change any of the switches. */
export async function PATCH(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return patchNotificationSettings(user, request);
}
