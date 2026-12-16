import { apiError, requireBearerUser, unauthorized } from "@/lib/api-v1";
import { createGroup, createGroupBodySchema, listGroups } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** GET /api/v1/groups — my groups with net and member count, plus
 *  pending invitations. Integer cents in each group's base currency. */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return listGroups(user);
}

/** POST /api/v1/groups — create a group, optionally inviting by email.
 *  Invitees start as INVITED; membership begins when they accept. */
export async function POST(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const parsed = createGroupBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Send a JSON body with a group name.");
  return createGroup(user, parsed.data, request.headers);
}
