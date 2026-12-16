import { apiJson, fetchBootstrap, requireBearerUser, unauthorized } from "@/lib/api-v1";

export const dynamic = "force-dynamic";

/** GET /api/v1/bootstrap — one round trip for app launch: profile,
 *  dashboard totals, friends with pairwise nets, groups with nets,
 *  pending requests and invitations, and needs-attention items.
 *  All amounts are integer cents (see lib/api-v1). */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return apiJson(await fetchBootstrap(user));
}
