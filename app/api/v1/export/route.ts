import { exportResponse } from "@/lib/api-v1-account";

export const dynamic = "force-dynamic";

/** GET /api/v1/export — JSON export of the signed-in user's data. */
export async function GET(request: Request) {
  return exportResponse(request);
}
