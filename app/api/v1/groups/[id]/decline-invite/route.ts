import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { declineGroupInvite } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/decline-invite — Decline a group invitation; the decline is remembered and re-invites are refused. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return declineGroupInvite(user, id);
}
