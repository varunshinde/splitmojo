import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { groupDetail } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** GET /api/v1/groups/:id — members with nets, settle plan, pending
 *  invitations, and the expense ledger (cursor-paginated). Invited
 *  users see only the invitation; non-members 404. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return groupDetail(user, id, new URL(request.url));
}
