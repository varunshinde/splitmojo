import { verifyEmailResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/verify-email — complete signup from the emailed token. */
export async function POST(request: Request) {
  return verifyEmailResponse(request);
}
