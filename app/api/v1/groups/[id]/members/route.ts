import { apiError, requireBearerUser, unauthorized } from "@/lib/api-v1";
import { addGroupMembers, addMembersBodySchema } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/members — invite by email(s) or user id(s).
 *  Members only (others 404). A previous decline is final; an invite
 *  to someone who blocked me is recorded suppressed, exactly like web. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const parsed = addMembersBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Send email, emails, or userIds.");
  const { id } = await params;
  return addGroupMembers(user, id, parsed.data, request.headers);
}
