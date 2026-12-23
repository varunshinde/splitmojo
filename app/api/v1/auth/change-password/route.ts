import { changePasswordResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/change-password — body { currentPassword,
 *  newPassword }. Other sessions revoked, trusted devices removed,
 *  the calling session stays alive (web Settings semantics). */
export async function POST(request: Request) {
  return changePasswordResponse(request);
}
