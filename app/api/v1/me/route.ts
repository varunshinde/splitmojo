import { apiJson, publicProfile, requireBearerUser, unauthorized } from "@/lib/api-v1";
import { deleteAccountResponse, patchProfileResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/me — the signed-in user's profile. */
export async function GET(request: Request) {
  const user = await requireBearerUser(request.headers);
  if (!user) return unauthorized();
  return apiJson({ user: publicProfile(user) });
}

/** PATCH /api/v1/me — update name and/or default currency. */
export async function PATCH(request: Request) {
  return patchProfileResponse(request);
}

/** DELETE /api/v1/me — delete the signed-in account. Body:
 *  { currentPassword }. Every session of the account ends. */
export async function DELETE(request: Request) {
  return deleteAccountResponse(request);
}
