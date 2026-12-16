import { resetPasswordResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/reset-password — consume a reset token, revoke sessions. */
export async function POST(request: Request) {
  return resetPasswordResponse(request);
}
