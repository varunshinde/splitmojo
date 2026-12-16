import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { friendAction } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** POST /api/v1/friends/:id/decline — Decline an incoming friend request (expenses split while pending stand). Mirrors the web
 *  guards; a guard that does not apply reports applied:false. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return friendAction(user, id, "decline");
}
