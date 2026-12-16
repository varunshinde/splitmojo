import { insightsResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/insights?period= — spending insights, web semantics. */
export async function GET(request: Request) {
  return insightsResponse(request);
}
