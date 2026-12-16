import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { acceptGroupInvite } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/accept-invite — Accept a group invitation; membership and the inviter friendship start now. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return acceptGroupInvite(user, id);
}
