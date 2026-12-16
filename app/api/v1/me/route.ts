import { apiJson, publicProfile, requireBearerUser, unauthorized } from "@/lib/api-v1";

export const dynamic = "force-dynamic";

/** GET /api/v1/me — the signed-in user's profile. */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return apiJson({ user: publicProfile(user) });
}
