import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { setGroupMute } from "@/lib/api-v1-notifications";

export const dynamic = "force-dynamic";

/** PUT /api/v1/groups/:id/notifications — mute or unmute one group. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return setGroupMute(user, id, request);
}
