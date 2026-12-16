import { forgotPasswordResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/forgot-password — always generic, web semantics. */
export async function POST(request: Request) {
  return forgotPasswordResponse(request);
}
