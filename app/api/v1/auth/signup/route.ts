import { signupResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/signup — generic check-email outcome, web semantics. */
export async function POST(request: Request) {
  return signupResponse(request);
}
