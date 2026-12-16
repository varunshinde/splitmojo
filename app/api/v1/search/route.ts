import { searchResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/search?q= — global search over the viewer's own data. */
export async function GET(request: Request) {
  return searchResponse(request);
}
