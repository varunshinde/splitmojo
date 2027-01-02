import { groupActivityResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/groups/:id/activity?limit=&cursor= — the group's feed,
 *  newest first: the same entries GET /api/v1/activity?events=all has
 *  for this group. Members only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return groupActivityResponse(request, (await params).id);
}
