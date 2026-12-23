import { insightsExplorerResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/insights/explorer?period=&month=&with= — everything the
 *  web Insights page shows, computed by the same code. */
export async function GET(request: Request) {
  return insightsExplorerResponse(request);
}
