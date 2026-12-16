import { requireBearerUser, unauthorized } from "@/lib/api-v1";
import { leaveGroup } from "@/lib/api-v1-social";

export const dynamic = "force-dynamic";

/** POST /api/v1/groups/:id/leave — Leave a group; past expenses and balances stand, balance at leave time is reported. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  const { id } = await params;
  return leaveGroup(user, id);
}
