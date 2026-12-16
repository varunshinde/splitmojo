import { destroySessionByToken } from "@/lib/auth";
import { apiJson, bearerToken, requireBearerUser, unauthorized } from "@/lib/api-v1";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/logout — deletes exactly the session the bearer
 *  token points at. Other devices stay signed in. */
export async function POST(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  await destroySessionByToken(bearerToken(request.headers));
  return apiJson({ ok: true });
}
