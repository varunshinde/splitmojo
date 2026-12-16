import { apiError, requireBearerUser, unauthorized } from "@/lib/api-v1";
import { addFriend, addFriendBodySchema, listFriends } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** GET /api/v1/friends — accepted friends with pairwise nets, pending
 *  requests both ways, and people I blocked. Integer cents. */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return listFriends(user);
}

/** POST /api/v1/friends — add by email. Mirrors the web rules and its
 *  non-revealing response: request_sent is identical for a registered
 *  user, a new placeholder, an already-pending request, and a blocked
 *  pair. Adding someone who already asked me accepts their request. */
export async function POST(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const parsed = addFriendBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Send a JSON body with an email.");
  return addFriend(user, parsed.data.email, request.headers);
}
