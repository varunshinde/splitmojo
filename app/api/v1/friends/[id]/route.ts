import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { friendDetail } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** GET /api/v1/friends/:id — profile, pairwise net, and the story
 *  timeline (signed effect + running balance, cursor-paginated).
 *  Same visibility gate as the web friend page; anything else 404s. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return friendDetail(user, id, new URL(request.url));
}
