import { activityResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/activity?limit=&cursor= — the signed-in user's feed,
 *  newest first, cursor-paginated (see lib/api-v1-account.ts). */
export async function GET(request: Request) {
  return activityResponse(request);
}
